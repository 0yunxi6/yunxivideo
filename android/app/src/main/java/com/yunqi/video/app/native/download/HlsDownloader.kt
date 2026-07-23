package com.yunqi.video.app.native.download

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * HLS（m3u8）下载器：拉 m3u8 → 收集所有 ts 分片 → 并发下载 → 拼接成单文件。
 *
 * 设计注意：
 *  - 拼出来的不是真正的 mp4 容器，而是一个连续的 MPEG-TS 流。
 *    Android MediaPlayer 看后缀判断能不能播，所以输出文件后缀建议 .mp4。
 *  - 加密（#EXT-X-KEY）的 m3u8 这里没处理，遇到就 fail；常规视频站绝大多数是非加密 HLS。
 *  - master playlist（#EXT-X-STREAM-INF）会自动选第一条码率，不复杂。
 *  - 同时下载并发数限制 4，避免 CDN 流控。
 *  - 真实大小：阶段 0 用 HEAD 请求并发探每个 ts 的 Content-Length 累加得到真实总大小，
 *    然后才开始下载。这样进度条 100% 是真实数据，不再是估算。
 */
object HlsDownloader {

    /** 进度回调。totalBytes 在 onResolved 被回调一次后就是真实总大小。 */
    interface Listener {
        /** 阶段 0 完成：拿到了所有分片真实总大小。 */
        fun onResolved(totalSegments: Int, totalBytes: Long)
        /** 阶段 1：每下完一片回调一次。 */
        fun onProgress(downloadedSegments: Int, downloadedBytes: Long)
    }

    /**
     * 主入口。返回成功写入的字节数。失败抛异常。
     */
    suspend fun download(m3u8Url: String, outputFile: File, listener: Listener): Long = withContext(Dispatchers.IO) {
        val playlist = fetchPlaylist(m3u8Url)
        val resolved = resolveMasterIfNeeded(m3u8Url, playlist)
        val segments = parseSegments(resolved.first, resolved.second)
        if (segments.isEmpty()) throw IllegalStateException("m3u8 没有分片")
        if (resolved.second.contains("#EXT-X-KEY") &&
            !resolved.second.contains("METHOD=NONE")) {
            throw IllegalStateException("不支持加密的 HLS（DRM 受保护）")
        }

        outputFile.parentFile?.mkdirs()
        if (outputFile.exists()) outputFile.delete()

        val totalSegs = segments.size

        // 阶段 0: 并发 HEAD 探测每个分片真实大小，累加得到真实总大小
        val sizeGate = Semaphore(8)
        val segmentSizes = LongArray(totalSegs)
        coroutineScope {
            segments.mapIndexed { idx, segUrl ->
                async {
                    sizeGate.withPermit {
                        segmentSizes[idx] = headContentLength(segUrl)
                    }
                }
            }.awaitAll()
        }
        val realTotalBytes = segmentSizes.sum()
        listener.onResolved(totalSegs, realTotalBytes)

        val gate = Semaphore(4) // 实际下载并发上限

        // 临时分片目录
        val tmpDir = File(outputFile.parentFile, ".${outputFile.nameWithoutExtension}_parts")
        tmpDir.mkdirs()

        try {
            // 阶段 1：并发下载所有 ts 到临时目录
            val downloadedFiles = arrayOfNulls<File>(totalSegs)
            val doneCount = java.util.concurrent.atomic.AtomicInteger(0)
            val doneBytes = java.util.concurrent.atomic.AtomicLong(0)
            coroutineScope {
                segments.mapIndexed { idx, segUrl ->
                    async {
                        gate.withPermit {
                            val partFile = File(tmpDir, "%05d.ts".format(idx))
                            downloadSegment(segUrl, partFile)
                            downloadedFiles[idx] = partFile
                            // 用 atomic 替代 synchronized(this) — 后者锁的是匿名 SuspendLambda,
                            // 每个分片协程的 this 都不一样,不构成同步,会丢更新让进度倒退。
                            val newDone = doneCount.incrementAndGet()
                            val newBytes = doneBytes.addAndGet(partFile.length())
                            listener.onProgress(newDone, newBytes)
                        }
                    }
                }.awaitAll()
            }

            // 阶段 2：按顺序拼接到最终文件
            FileOutputStream(outputFile).use { out ->
                downloadedFiles.forEach { part ->
                    if (part == null || !part.exists()) throw IllegalStateException("分片缺失")
                    part.inputStream().use { it.copyTo(out, bufferSize = 64 * 1024) }
                }
            }
            return@withContext outputFile.length()
        } finally {
            // 不管成败都清理临时目录
            runCatching { tmpDir.deleteRecursively() }
        }
    }

    /**
     * HEAD 请求拿 Content-Length。CDN 不支持 HEAD 时降级用 Range 请求 0-0 拿
     * Content-Range 头里的总大小。两次都失败返回 0（不影响下载，只是这片大小未知）。
     */
    private fun headContentLength(url: String): Long {
        // 先 HEAD
        runCatching {
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "HEAD"
                connectTimeout = 6_000
                readTimeout = 8_000
                setRequestProperty("User-Agent", UA)
                instanceFollowRedirects = true
            }
            try {
                if (conn.responseCode in 200..299) {
                    val len = conn.getHeaderField("Content-Length")?.toLongOrNull() ?: -1L
                    if (len > 0) return len
                }
            } finally {
                conn.disconnect()
            }
        }
        // 再 Range 0-0 兜底
        runCatching {
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                setRequestProperty("Range", "bytes=0-0")
                setRequestProperty("User-Agent", UA)
                connectTimeout = 6_000
                readTimeout = 8_000
                instanceFollowRedirects = true
            }
            try {
                if (conn.responseCode in 200..299) {
                    // Content-Range: bytes 0-0/12345 → 抠出最后那个 12345
                    val cr = conn.getHeaderField("Content-Range").orEmpty()
                    val total = cr.substringAfter('/', "").trim().toLongOrNull()
                    if (total != null && total > 0) return total
                }
            } finally {
                conn.disconnect()
            }
        }
        return 0L
    }

    private fun fetchPlaylist(url: String): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 12_000
            setRequestProperty("User-Agent", UA)
            setRequestProperty("Accept", "*/*")
            val ref = pickReferer(url)
            if (ref.isNotBlank()) {
                setRequestProperty("Referer", ref)
                setRequestProperty("Origin", ref)
            }
            instanceFollowRedirects = true
        }
        try {
            if (conn.responseCode !in 200..299) {
                throw IllegalStateException("拉取 m3u8 失败 HTTP ${conn.responseCode}")
            }
            return conn.inputStream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    /**
     * 如果是 master playlist（多码率），选第一条 STREAM-INF 后面紧跟的 URI 当作真正的 m3u8，再拉一次。
     * 返回 (最终 m3u8 url, 最终 m3u8 文本)。
     */
    private fun resolveMasterIfNeeded(originalUrl: String, content: String): Pair<String, String> {
        if (!content.contains("#EXT-X-STREAM-INF")) return originalUrl to content
        val lines = content.lines()
        var idx = 0
        while (idx < lines.size) {
            if (lines[idx].startsWith("#EXT-X-STREAM-INF")) {
                if (idx + 1 < lines.size) {
                    val target = absoluteUrl(originalUrl, lines[idx + 1].trim())
                    if (target.isNotBlank()) {
                        return target to fetchPlaylist(target)
                    }
                }
            }
            idx += 1
        }
        return originalUrl to content
    }

    private fun parseSegments(playlistUrl: String, playlist: String): List<String> {
        val out = mutableListOf<String>()
        playlist.lines().forEach { rawLine ->
            val line = rawLine.trim()
            if (line.isEmpty() || line.startsWith("#")) return@forEach
            out.add(absoluteUrl(playlistUrl, line))
        }
        return out
    }

    private fun absoluteUrl(baseUrl: String, ref: String): String {
        if (ref.startsWith("http://") || ref.startsWith("https://")) return ref
        val base = URL(baseUrl)
        return if (ref.startsWith("/")) {
            URL(base.protocol, base.host, base.port, ref).toString()
        } else {
            val basePath = base.path.substringBeforeLast('/', "")
            URL(base.protocol, base.host, base.port, "$basePath/$ref").toString()
        }
    }

    /**
     * 下载单个 ts 分片到本地。成功写入即可，不做校验（HLS 没普及 hash）。
     * 失败时简单重试一次。
     */
    private fun downloadSegment(url: String, dest: File) {
        var lastError: Exception? = null
        repeat(2) { attempt ->
            try {
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 10_000
                    readTimeout = 30_000
                    setRequestProperty("User-Agent", UA)
                    val ref = pickReferer(url)
                    if (ref.isNotBlank()) {
                        setRequestProperty("Referer", ref)
                        setRequestProperty("Origin", ref)
                    }
                    instanceFollowRedirects = true
                }
                try {
                    if (conn.responseCode !in 200..299) {
                        throw IllegalStateException("HTTP ${conn.responseCode}")
                    }
                    conn.inputStream.use { input ->
                        FileOutputStream(dest).use { output ->
                            input.copyTo(output, bufferSize = 64 * 1024)
                        }
                    }
                    return
                } finally {
                    conn.disconnect()
                }
            } catch (e: Exception) {
                lastError = e
                if (attempt == 0) Thread.sleep(500)
            }
        }
        throw lastError ?: IllegalStateException("分片下载失败")
    }

    private const val UA =
        "Mozilla/5.0 (Linux; Android 13; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36"

    /** 根据视频 URL 的域名挑合适的 Referer。部分 CDN 不带 Referer 会 403。 */
    private fun pickReferer(url: String): String {
        val low = url.lowercase()
        return when {
            low.contains("bilivideo") || low.contains("upgcxcode") || low.contains("bilibili") -> "https://www.bilibili.com"
            low.contains("qq.com") || low.contains("vqq.com") || low.contains("qpic.cn") -> "https://v.qq.com"
            low.contains("youku") -> "https://v.youku.com"
            low.contains("iqiyi") -> "https://www.iqiyi.com"
            low.contains("mgtv") -> "https://www.mgtv.com"
            else -> ""
        }
    }
}
