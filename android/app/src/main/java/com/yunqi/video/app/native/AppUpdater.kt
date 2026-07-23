package com.yunqi.video.app.native

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.widget.Toast
import androidx.core.content.FileProvider
import com.yunqi.video.app.BuildConfig
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * App 内直接下载新版 APK（HttpURLConnection 流式写盘），下载完通过 FileProvider 打开安装界面。
 *
 * 设计要点：
 *  - 不再依赖系统 DownloadManager：部分 ROM 禁用/限制下载管理器时任务会永远停在
 *    "等待中(PENDING)"，改为 App 自己下载彻底避开。
 *  - 通过 [progressFlow] 暴露实时进度（百分比 / 已下载字节 / 总字节 / 状态），
 *    Compose UI 直接 collect 显示进度条。
 *  - 启动下载之前先检查"未知来源"权限（Android 8+），引导授权后再开始下载。
 *  - 下载失败 → 自动回退浏览器打开下载链接。
 *  - 同一时刻只允许一个更新下载在飞，避免重复触发。
 */
object AppUpdater {

    /** 下载状态。Compose UI 从 [progressFlow] 读这个数据展示。 */
    data class Progress(
        val active: Boolean = false,
        val totalBytes: Long = 0L,
        val downloadedBytes: Long = 0L,
        /** 0~100，未知时为 -1。 */
        val percent: Int = -1,
        /** "下载中" / "已完成" / "失败：xxx" / "请授权安装权限" / "" */
        val status: String = "",
        /** 是否需要用户去授予"未知来源"权限。 */
        val needsInstallPermission: Boolean = false
    )

    private val _progress = MutableStateFlow(Progress())
    val progressFlow: StateFlow<Progress> = _progress.asStateFlow()

    @Volatile private var downloading = false
    private val handler = Handler(Looper.getMainLooper())

    /**
     * 触发下载。如果还没授权"未知来源"，先弹设置页让用户授权，然后用户再点一次更新即可。
     * 已经在下载中时只会 toast 提醒一次，不会重复下载。
     */
    fun startDownload(context: Context, downloadUrl: String, fileName: String = "yunqi-video-update.apk") {
        val sanitizedUrl = downloadUrl.trim()
        if (sanitizedUrl.isEmpty()) {
            Toast.makeText(context, "下载地址为空", Toast.LENGTH_SHORT).show()
            return
        }

        // 提前检查安装权限：避免下完了才发现没权限装
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val canInstall = runCatching { context.packageManager.canRequestPackageInstalls() }.getOrDefault(false)
            if (!canInstall) {
                _progress.value = _progress.value.copy(
                    active = false,
                    needsInstallPermission = true,
                    status = "需要先开启「允许安装未知应用」"
                )
                runCatching {
                    val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(intent)
                    Toast.makeText(context, "请允许「云栖Video」安装应用，授权后回 App 重新点击更新", Toast.LENGTH_LONG).show()
                }
                return
            }
        }

        if (downloading) {
            Toast.makeText(context, "已经在下载更新", Toast.LENGTH_SHORT).show()
            return
        }
        downloading = true
        _progress.value = Progress(active = true, percent = 0, status = "正在连接…")

        val appContext = context.applicationContext
        Thread {
            val file = File(appContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), fileName)
            runCatching { if (file.exists()) file.delete() }
            val result = runCatching { downloadTo(sanitizedUrl, file) }
            downloading = false
            handler.post {
                result.onSuccess {
                    if (file.exists() && file.length() > 0L) {
                        _progress.value = Progress(
                            active = false,
                            totalBytes = file.length(),
                            downloadedBytes = file.length(),
                            percent = 100,
                            status = "下载完成，准备安装"
                        )
                        installApk(appContext, file)
                    } else {
                        _progress.value = Progress(active = false, status = "下载完成但找不到 APK 文件")
                        Toast.makeText(appContext, "下载完成但找不到 APK 文件", Toast.LENGTH_LONG).show()
                    }
                }.onFailure { e ->
                    runCatching { file.delete() }
                    _progress.value = Progress(active = false, status = "下载失败：${e.message ?: "网络异常"}")
                    Toast.makeText(appContext, "下载失败，改用浏览器下载", Toast.LENGTH_LONG).show()
                    openInBrowser(appContext, sanitizedUrl)
                }
            }
        }.also { it.isDaemon = true }.start()
    }

    /** 流式下载到 [dest]，边下边更新 [_progress]。支持 302 跳转。 */
    private fun downloadTo(url: String, dest: File) {
        var current = url
        var redirects = 0
        while (true) {
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15_000
                readTimeout = 30_000
                instanceFollowRedirects = true
                setRequestProperty("Accept", "*/*")
            }
            try {
                val code = conn.responseCode
                if (code in 300..399) {
                    val next = conn.getHeaderField("Location")
                    if (next.isNullOrBlank() || redirects >= 5) throw IllegalStateException("重定向失败（HTTP $code）")
                    current = next
                    redirects++
                    continue
                }
                if (code !in 200..299) throw IllegalStateException("服务器返回 HTTP $code")
                val total = conn.getHeaderField("Content-Length")?.toLongOrNull() ?: -1L
                var downloaded = 0L
                var lastPost = 0L
                conn.inputStream.use { input ->
                    FileOutputStream(dest).use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            downloaded += n
                            val now = System.currentTimeMillis()
                            if (now - lastPost >= 500L) {
                                lastPost = now
                                val percent = if (total > 0L) (downloaded * 100L / total).toInt().coerceIn(0, 100) else -1
                                _progress.value = Progress(
                                    active = true,
                                    totalBytes = total.coerceAtLeast(0L),
                                    downloadedBytes = downloaded,
                                    percent = percent,
                                    status = "下载中"
                                )
                            }
                        }
                        out.fd.sync()
                    }
                }
                if (total > 0L && downloaded < total) throw IllegalStateException("下载不完整（$downloaded/$total）")
                return
            } finally {
                conn.disconnect()
            }
        }
    }

    /**
     * 用户在设置页里手动点了授权后，回 App 时调用一次清理 needsInstallPermission 标志。
     */
    fun clearPermissionFlag() {
        if (_progress.value.needsInstallPermission) {
            _progress.value = Progress()
        }
    }

    private fun openInBrowser(context: Context, url: String) {
        runCatching {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            Toast.makeText(context, "已用浏览器打开下载链接", Toast.LENGTH_SHORT).show()
            _progress.value = Progress(active = false, status = "已交给浏览器下载")
        }.onFailure {
            Toast.makeText(context, "下载失败：${it.message}", Toast.LENGTH_LONG).show()
            _progress.value = Progress(active = false, status = "失败：${it.message}")
        }
    }

    private fun installApk(context: Context, file: File) {
        // Android 8+ 需要应用层「安装未知来源」权限；没开就引导用户去开
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val canInstall = runCatching { context.packageManager.canRequestPackageInstalls() }.getOrDefault(false)
            if (!canInstall) {
                _progress.value = _progress.value.copy(
                    needsInstallPermission = true,
                    status = "请授权后再点安装"
                )
                runCatching {
                    val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(intent)
                    Toast.makeText(context, "请允许「云栖Video」安装应用，授权后回到下载列表点击安装", Toast.LENGTH_LONG).show()
                }
                return
            }
        }
        val uri: Uri = try {
            FileProvider.getUriForFile(
                context,
                "${BuildConfig.APPLICATION_ID}.fileprovider",
                file
            )
        } catch (e: Exception) {
            Toast.makeText(context, "无法访问下载文件：${e.message}", Toast.LENGTH_LONG).show()
            return
        }
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        runCatching { context.startActivity(intent) }.onFailure {
            Toast.makeText(context, "唤起安装界面失败：${it.message}", Toast.LENGTH_LONG).show()
        }
    }
}
