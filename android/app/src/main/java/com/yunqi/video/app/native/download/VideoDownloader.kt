package com.yunqi.video.app.native.download

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import com.yunqi.video.app.native.data.DownloadStatus
import com.yunqi.video.app.native.data.DownloadStore
import com.yunqi.video.app.native.data.DownloadTask
import com.yunqi.video.app.native.data.ParserApi
import com.yunqi.video.app.native.parser.ParserSniffer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/**
 * 视频下载调度中心（应用全局单例）。
 *
 * 设计要点：
 *  - 文件输出路径：app 私有 cache 临时下载，下完调用 [exportToPublicMovies] 用 MediaStore
 *    复制到公共 /sdcard/Movies/yunqi-downloads/，所有手机自带文件管理器都能看见，
 *    卸载 app 不会丢失。
 *  - 后缀统一 .mp4：MPEG-TS 流封 .mp4 后缀，Android MediaPlayer / 系统播放器都认。
 *  - 进度全部基于真实数据：HEAD 探测拿真实总大小，每秒计算真实速度。
 */
object VideoDownloader {

    private const val TAG = "VideoDownloader"
    private val mutex = Mutex()
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private val activeJobs = mutableMapOf<String, Job>()

    private val _tasks = MutableStateFlow<List<DownloadTask>>(emptyList())
    val tasksFlow: StateFlow<List<DownloadTask>> = _tasks.asStateFlow()

    @Volatile private var initialized = false

    /** Application 启动时调用一次：从 SP 恢复任务列表，把上次 DOWNLOADING 标记成 PAUSED。 */
    fun init(context: Context) {
        if (initialized) return
        initialized = true
        val store = DownloadStore.get(context)
        val restored = store.loadAll().map { task ->
            if (task.status == DownloadStatus.DOWNLOADING || task.status == DownloadStatus.SNIFFING)
                task.copy(status = DownloadStatus.PAUSED, speedBytesPerSec = 0L)
            else task.copy(speedBytesPerSec = 0L)
        }
        _tasks.value = restored
    }

    /**
     * 入队一个新任务。activity 用于 ParserSniffer。
     * 优先级：directMediaUrl > MediaUrlCache > ParserSniffer 实时嗅探。
     */
    fun enqueue(
        activity: Activity,
        sourceUrl: String,
        title: String,
        seriesTitle: String,
        episode: String,
        cover: String,
        platform: String,
        parsers: List<ParserApi>,
        directMediaUrl: String = ""
    ): String {
        val context = activity.applicationContext

        // 同一 sourceUrl 已经在下载或者已完成，不再重复入队
        val existing = _tasks.value.find { it.sourceUrl == sourceUrl &&
            (it.status == DownloadStatus.DONE || it.status == DownloadStatus.DOWNLOADING || it.status == DownloadStatus.SNIFFING) }
        if (existing != null) return existing.id

        val resolvedMediaUrl = directMediaUrl.ifBlank {
            com.yunqi.video.app.native.parser.MediaUrlCache.get(sourceUrl).orEmpty()
        }

        val id = UUID.randomUUID().toString()
        val safeName = sanitizeFileName(seriesTitle.ifBlank { title }, episode)
        // 临时输出在 app 私有 cache 下，下完后导出到公共 Movies
        val tmpDir = File(context.cacheDir, "yunqi-downloads")
        tmpDir.mkdirs()
        val tmpFile = File(tmpDir, "$safeName.mp4")

        val task = DownloadTask(
            id = id,
            sourceUrl = sourceUrl,
            title = title,
            seriesTitle = seriesTitle,
            episode = episode,
            cover = cover,
            platform = platform,
            mediaUrl = resolvedMediaUrl,
            mediaType = guessTypeFromUrl(resolvedMediaUrl),
            localFile = tmpFile.absolutePath,
            status = if (resolvedMediaUrl.isBlank()) DownloadStatus.SNIFFING else DownloadStatus.DOWNLOADING
        )
        updateTasks(context) { it + task }
        startTask(activity, task, parsers)
        return id
    }

    fun remove(context: Context, id: String) {
        activeJobs.remove(id)?.cancel()
        val task = _tasks.value.find { it.id == id }
        task?.let { deleteTaskFile(context, it) }
        updateTasks(context) { list -> list.filterNot { it.id == id } }
    }

    /**
     * 删除任务文件。
     *  - localFile 是 content:// URI → 用 ContentResolver.delete(uri, ...) 直接删
     *  - localFile 是文件路径 → File.delete()
     *  - 同时清理早期版本可能留在 cache 临时目录里的同名文件
     */
    private fun deleteTaskFile(context: Context, task: DownloadTask) {
        val path = task.localFile
        if (path.isBlank()) return

        if (path.startsWith("content://")) {
            // MediaStore 写入的文件：用 ContentResolver 删，scoped storage 这是唯一办法
            runCatching {
                context.contentResolver.delete(Uri.parse(path), null, null)
            }
        } else {
            runCatching { File(path).delete() }
            // Android 9- 公共 Movies 目录可能也有匹配文件
            runCatching {
                val pubDir = publicMoviesDir()
                if (pubDir.exists()) {
                    val name = File(path).name
                    File(pubDir, name).takeIf { it.exists() }?.delete()
                }
            }
        }

        // 清理 cache 临时目录里的残留分片/拼接产物
        runCatching {
            val tmp = File(context.cacheDir, "yunqi-downloads")
            if (tmp.exists()) {
                val baseName = File(path).nameWithoutExtension
                tmp.listFiles { f -> f.nameWithoutExtension == baseName }
                    ?.forEach { it.delete() }
            }
        }
    }

    fun pause(context: Context, id: String) {
        activeJobs.remove(id)?.cancel()
        updateTasks(context) { list ->
            list.map {
                if (it.id == id && it.status == DownloadStatus.DOWNLOADING)
                    it.copy(status = DownloadStatus.PAUSED, speedBytesPerSec = 0L)
                else it
            }
        }
    }

    fun retry(activity: Activity, id: String, parsers: List<ParserApi>) {
        val task = _tasks.value.find { it.id == id } ?: return
        if (task.status == DownloadStatus.DOWNLOADING || task.status == DownloadStatus.SNIFFING) return
        val resetTask = task.copy(
            status = if (task.mediaUrl.isBlank()) DownloadStatus.SNIFFING else DownloadStatus.DOWNLOADING,
            errorMessage = "",
            downloadedSegments = 0,
            downloadedBytes = 0L,
            speedBytesPerSec = 0L
        )
        updateTasks(activity.applicationContext) { list -> list.map { if (it.id == id) resetTask else it } }
        startTask(activity, resetTask, parsers)
    }

    private fun startTask(activity: Activity, task: DownloadTask, parsers: List<ParserApi>) {
        val context = activity.applicationContext
        val job = scope.launch {
            try {
                // 阶段 1: 解析媒体 URL
                val mediaUrl = if (task.mediaUrl.isNotBlank()) task.mediaUrl else {
                    updateOne(context, task.id) { it.copy(status = DownloadStatus.SNIFFING) }

                    // 1.1 先看 MediaUrlCache（用户先打开了播放页时会被填进去）。
                    //     polling 5 秒 — 给 EmbeddedPlayer 一点时间;没命中就直接走 sniffer,不耽误时间。
                    val cached = waitForCache(task.sourceUrl, totalWaitMs = 5_000L)
                    if (!cached.isNullOrBlank()) {
                        cached
                    } else {
                        // 1.2 缓存没命中 → 起隐藏 WebView 嗅探。单条线路最长 60s,失败再切下一条
                        val sniffer = ParserSniffer(context)
                        val sniffed = sniffer.sniff(activity, task.sourceUrl, parsers, timeoutMs = 60_000L)
                        if (sniffed.isBlank()) throw IllegalStateException("无法解析出媒体 URL")
                        com.yunqi.video.app.native.parser.MediaUrlCache.put(task.sourceUrl, sniffed)
                        sniffed
                    }
                }

                val mediaType = guessTypeFromUrl(mediaUrl)
                val tmpFile = File(task.localFile) // 已经是 .mp4 了
                updateOne(context, task.id) {
                    it.copy(
                        mediaUrl = mediaUrl,
                        mediaType = mediaType,
                        status = DownloadStatus.DOWNLOADING
                    )
                }

                // 阶段 2: 实际下载到 tmpFile
                when (mediaType) {
                    "hls" -> downloadHls(context, task.id, mediaUrl, tmpFile)
                    "mp4" -> downloadMp4(context, task.id, mediaUrl, tmpFile)
                    else -> throw IllegalStateException("不支持的媒体格式：$mediaUrl")
                }

                // 阶段 3: 导出到公共 Movies/yunqi-downloads（系统相册和文件管理器都看得见，卸载 app 不删）
                val finalSize = tmpFile.length()
                val publicPath = exportToPublicMovies(context, tmpFile)
                runCatching { tmpFile.delete() }

                updateOne(context, task.id) {
                    it.copy(
                        status = DownloadStatus.DONE,
                        localFile = publicPath ?: it.localFile,
                        totalBytes = finalSize,
                        downloadedBytes = finalSize,
                        speedBytesPerSec = 0L,
                        finishedAt = System.currentTimeMillis()
                    )
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "下载失败 id=${task.id}", e)
                updateOne(context, task.id) {
                    it.copy(
                        status = DownloadStatus.FAILED,
                        errorMessage = friendlyError(e),
                        speedBytesPerSec = 0L
                    )
                }
            } finally {
                activeJobs.remove(task.id)
            }
        }
        activeJobs[task.id] = job
    }

    /** 错误转人话。 */
    private fun friendlyError(e: Exception): String {
        val msg = e.message.orEmpty()
        return when {
            msg.contains("Timed out", ignoreCase = true) ||
            msg.contains("timeout", ignoreCase = true) -> "解析超时，请先打开播放器播放一下再重试"
            msg.contains("加密") -> "该视频含 DRM 加密，无法下载"
            msg.contains("无法解析") -> "未能拿到视频地址，请先打开播放器播放一下再重试"
            else -> msg.ifBlank { e::class.java.simpleName }
        }
    }

    /**
     * 等待 [MediaUrlCache] 命中。EmbeddedPlayer 在播放视频时会把嗅到的 m3u8 写进缓存,
     * 这个方法每 0.5s 查一次,命中立刻返回。期间不阻塞协程,可以被 cancel。
     */
    private suspend fun waitForCache(sourceUrl: String, totalWaitMs: Long): String? {
        val start = System.currentTimeMillis()
        while (System.currentTimeMillis() - start < totalWaitMs) {
            val hit = com.yunqi.video.app.native.parser.MediaUrlCache.get(sourceUrl)
            if (!hit.isNullOrBlank()) return hit
            kotlinx.coroutines.delay(500L)
        }
        return null
    }

    private suspend fun downloadHls(context: Context, id: String, mediaUrl: String, outFile: File) {
        // 速度采样：每秒 timer 拿当前 downloadedBytes 与上一次的差。
        val speedTracker = SpeedTracker { bps ->
            updateOne(context, id) { it.copy(speedBytesPerSec = bps) }
        }
        try {
            HlsDownloader.download(mediaUrl, outFile, object : HlsDownloader.Listener {
                override fun onResolved(totalSegments: Int, totalBytes: Long) {
                    updateOne(context, id) {
                        it.copy(totalSegments = totalSegments, totalBytes = totalBytes)
                    }
                }
                override fun onProgress(downloadedSegments: Int, downloadedBytes: Long) {
                    speedTracker.report(downloadedBytes)
                    updateOne(context, id) {
                        it.copy(downloadedSegments = downloadedSegments, downloadedBytes = downloadedBytes)
                    }
                }
            })
        } finally {
            speedTracker.stop()
        }
    }

    private suspend fun downloadMp4(context: Context, id: String, mediaUrl: String, outFile: File) = withContext(Dispatchers.IO) {
        if (outFile.exists()) outFile.delete()
        outFile.parentFile?.mkdirs()
        val conn = (URL(mediaUrl).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 30_000
            setRequestProperty(
                "User-Agent",
                "Mozilla/5.0 (Linux; Android 13; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36"
            )
            // B 站 / 部分 CDN 必须带 Referer，否则 403。根据域名挑合适的 Referer 头
            val low = mediaUrl.lowercase()
            val referer = when {
                low.contains("bilivideo") || low.contains("upgcxcode") || low.contains("bilibili") -> "https://www.bilibili.com"
                low.contains("qq.com") || low.contains("vqq.com") || low.contains("qpic.cn") -> "https://v.qq.com"
                low.contains("youku") -> "https://v.youku.com"
                low.contains("iqiyi") -> "https://www.iqiyi.com"
                low.contains("mgtv") -> "https://www.mgtv.com"
                else -> ""
            }
            if (referer.isNotBlank()) {
                setRequestProperty("Referer", referer)
                setRequestProperty("Origin", referer)
            }
            instanceFollowRedirects = true
        }
        val speedTracker = SpeedTracker { bps ->
            updateOne(context, id) { it.copy(speedBytesPerSec = bps) }
        }
        try {
            if (conn.responseCode !in 200..299) throw IllegalStateException("HTTP ${conn.responseCode}")
            // 真实总大小（MP4 服务器一般都返回 Content-Length）
            val total = conn.getHeaderField("Content-Length")?.toLongOrNull()?.takeIf { it > 0 } ?: 0L
            updateOne(context, id) { it.copy(totalBytes = total) }

            conn.inputStream.use { input ->
                FileOutputStream(outFile).use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var written = 0L
                    var lastUpdate = System.currentTimeMillis()
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        output.write(buffer, 0, read)
                        written += read
                        val now = System.currentTimeMillis()
                        if (now - lastUpdate > 300L) {
                            lastUpdate = now
                            val w = written
                            speedTracker.report(w)
                            updateOne(context, id) { it.copy(downloadedBytes = w) }
                        }
                    }
                    updateOne(context, id) {
                        it.copy(
                            downloadedBytes = written,
                            totalBytes = if (total > 0) total else written
                        )
                    }
                }
            }
        } finally {
            conn.disconnect()
            speedTracker.stop()
        }
    }

    /**
     * 把临时文件导出到公共 Movies/yunqi-downloads/。
     * Android 10+ 用 MediaStore（无需权限），Android 9- 直接写公共目录。
     * 返回最终的本地路径（用于 UI 展示和打开文件）。失败时返回 null。
     */
    private fun exportToPublicMovies(context: Context, src: File): String? {
        if (!src.exists() || src.length() == 0L) return null
        val fileName = src.name
        return runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                exportViaMediaStore(context, src, fileName)
            } else {
                exportViaLegacyFile(src, fileName)
            }
        }.getOrElse {
            Log.e(TAG, "导出到公共 Movies 失败", it)
            null
        }
    }

    private fun exportViaMediaStore(context: Context, src: File, fileName: String): String? {
        val resolver = context.contentResolver
        val collection = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        val values = ContentValues().apply {
            put(MediaStore.Video.Media.DISPLAY_NAME, fileName)
            put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
            put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/yunqi-downloads")
            put(MediaStore.Video.Media.IS_PENDING, 1)
        }
        val uri: Uri = resolver.insert(collection, values) ?: return null
        try {
            resolver.openOutputStream(uri)?.use { out ->
                src.inputStream().use { it.copyTo(out, 64 * 1024) }
            } ?: return null
            values.clear()
            values.put(MediaStore.Video.Media.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
        } catch (e: Exception) {
            runCatching { resolver.delete(uri, null, null) }
            throw e
        }
        // 直接返回 content:// URI，DownloadsScreen 用 Uri.parse 后给 Intent，
        // 比走物理路径再 FileProvider.getUriForFile 稳得多（公共目录路径不在 file_paths 配置里）
        return uri.toString()
    }

    private fun exportViaLegacyFile(src: File, fileName: String): String {
        val dir = publicMoviesDir()
        dir.mkdirs()
        val dest = File(dir, fileName)
        if (dest.exists()) dest.delete()
        src.inputStream().use { input ->
            FileOutputStream(dest).use { output ->
                input.copyTo(output, 64 * 1024)
            }
        }
        return dest.absolutePath
    }

    private fun publicMoviesDir(): File =
        File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), "yunqi-downloads")

    /** 文件名只保留字母/数字/中文/下划线/横线，避免奇怪字符让 MediaStore 失败。 */
    private fun sanitizeFileName(seriesOrTitle: String, episode: String): String {
        val base = (seriesOrTitle.take(40) + (if (episode.isNotBlank()) "_$episode" else ""))
            .replace(Regex("[^\\w\\u4e00-\\u9fa5_-]"), "_")
            .replace(Regex("_+"), "_")
            .trim('_')
        return base.ifBlank { "video_${System.currentTimeMillis()}" }
    }

    private fun guessTypeFromUrl(url: String): String {
        val low = url.lowercase().substringBefore('?').substringBefore('#')
        return when {
            low.endsWith(".m3u8") || low.endsWith(".m3u") -> "hls"
            low.endsWith(".mp4") || low.endsWith(".m4v") -> "mp4"
            // B 站 DASH 视频分轨 / FLV 直链 / B 站 CDN 域名 → 当 mp4 类直流下载
            low.endsWith(".m4s") || low.endsWith(".flv") -> "mp4"
            url.lowercase().contains(".m3u8") -> "hls"
            url.lowercase().contains("upgcxcode") || url.lowercase().contains("bilivideo") -> "mp4"
            url.isBlank() -> "unknown"
            else -> "unknown"
        }
    }

    private fun updateTasks(context: Context, transform: (List<DownloadTask>) -> List<DownloadTask>) {
        scope.launch {
            mutex.withLock {
                val newList = transform(_tasks.value)
                _tasks.value = newList
                DownloadStore.get(context).saveAll(newList)
            }
        }
    }

    private fun updateOne(context: Context, id: String, transform: (DownloadTask) -> DownloadTask) {
        updateTasks(context) { list ->
            list.map { if (it.id == id) transform(it) else it }
        }
    }
}

/**
 * 速度采样器：每 1 秒计算一次 (当前字节 - 1 秒前字节) 作为瞬时速度,
 * 用 EWMA(指数移动平均, alpha=0.4) 平滑抖动。这样既是真实数据,又不会因为
 * TCP 缓冲导致的"突增→空窗"波动让 UI 数字疯狂跳。
 */
private class SpeedTracker(private val onSpeed: (bytesPerSec: Long) -> Unit) {
    @Volatile private var lastBytes: Long = 0
    @Volatile private var currentBytes: Long = 0
    @Volatile private var smoothed: Double = 0.0
    private val timer = java.util.Timer(true)
    init {
        timer.schedule(object : java.util.TimerTask() {
            override fun run() {
                val instant = (currentBytes - lastBytes).coerceAtLeast(0L)
                lastBytes = currentBytes
                // EWMA: smoothed = 0.4 * instant + 0.6 * prev
                smoothed = if (smoothed == 0.0) instant.toDouble()
                else 0.4 * instant + 0.6 * smoothed
                onSpeed(smoothed.toLong())
            }
        }, 1_000L, 1_000L)
    }
    fun report(bytes: Long) { currentBytes = bytes }
    fun stop() { runCatching { timer.cancel() } }
}
