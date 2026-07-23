package com.yunqi.video.app.native.parser

import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

/**
 * 媒体 URL 缓存：当 EmbeddedPlayer / WebPlayerScreen 已经在播放某个 sourceUrl 时，
 * 它的 WebView 在 shouldInterceptRequest 钩子里嗅到的真实 m3u8/mp4 会被记到这里。
 *
 * VideoDownloader 入队时优先查这张表 —— 已经播过的视频不需要二次嗅探，
 * 直接拿缓存的 m3u8 开下就行，省掉 ParserSniffer 起隐藏 WebView 的全部开销，
 * 也避免和正在播放的 WebView 抢资源。
 *
 * 容量上限 50 条，按 LRU 简单淘汰；进程退出即丢，不持久化（媒体 URL 通常带签名时效）。
 */
object MediaUrlCache {
    private const val MAX_ENTRIES = 50
    private val map = ConcurrentHashMap<String, String>()
    /** 简单维护一个写入顺序队列，便于 LRU 淘汰。 */
    private val order = ArrayDeque<String>()

    fun put(sourceUrl: String, mediaUrl: String) {
        if (sourceUrl.isBlank() || mediaUrl.isBlank()) return
        if (!isMediaUrl(mediaUrl)) return
        synchronized(this) {
            val existing = map[sourceUrl]
            // Keep a manifest or complete file when later network requests are only segments.
            if (existing == mediaUrl) return
            if (existing != null && mediaPriority(existing) >= mediaPriority(mediaUrl)) return
            map[sourceUrl] = mediaUrl
            order.remove(sourceUrl)
            order.addLast(sourceUrl)
            while (order.size > MAX_ENTRIES) {
                val first = order.removeFirst()
                map.remove(first)
            }
        }
    }

    fun get(sourceUrl: String): String? = map[sourceUrl]

    fun remove(sourceUrl: String) {
        synchronized(this) {
            map.remove(sourceUrl)
            order.remove(sourceUrl)
        }
    }

    fun getCastable(sourceUrl: String): String? =
        map[sourceUrl]?.takeIf(::isCastableUrl)

    fun isCastableUrl(url: String): Boolean {
        val lower = url.lowercase(Locale.ROOT)
        val pathOnly = lower.substringBefore('?').substringBefore('#')
        return pathOnly.endsWith(".m3u8") || pathOnly.endsWith(".m3u") ||
            pathOnly.endsWith(".mp4") || pathOnly.endsWith(".m4v") ||
            lower.contains(".m3u8")
    }

    fun mimeType(url: String): String {
        val lower = url.lowercase(Locale.ROOT)
        return when {
            lower.contains(".m3u8") || lower.contains(".m3u") -> "application/vnd.apple.mpegurl"
            lower.contains(".m4v") -> "video/x-m4v"
            lower.contains(".mp4") -> "video/mp4"
            else -> "application/octet-stream"
        }
    }

    fun clear() {
        synchronized(this) {
            map.clear()
            order.clear()
        }
    }

    /** 判断是否是真正的主媒体 URL；m4s/ts 分片不能作为播放器入口。 */
    fun isMediaUrl(url: String): Boolean {
        val lower = url.lowercase(Locale.ROOT)
        val pathOnly = lower.substringBefore('?').substringBefore('#')
        // 优先认 m3u8 / mpd（流式清单文件）
        if (pathOnly.endsWith(".m3u8") || pathOnly.endsWith(".m3u") || pathOnly.endsWith(".mpd")) return true
        if (lower.contains(".m3u8") || lower.contains(".mpd")) return true
        // mp4 / m4v 直链
        if (pathOnly.endsWith(".mp4") || pathOnly.endsWith(".m4v")) return true
        // flv 是完整媒体；.m4s/.ts 只是分片，绝不能作为最终播放候选。
        if (pathOnly.endsWith(".flv")) return true
        // ts 分片不要存（每分钟好几条，会刷掉真正的 m3u8）
        return false
    }

    private fun mediaPriority(url: String): Int {
        val lower = url.lowercase(Locale.ROOT)
        val pathOnly = lower.substringBefore('?').substringBefore('#')
        return when {
            pathOnly.endsWith(".m3u8") || pathOnly.endsWith(".m3u") || lower.contains(".m3u8") -> 100
            pathOnly.endsWith(".mp4") || pathOnly.endsWith(".m4v") -> 90
            pathOnly.endsWith(".mpd") || lower.contains(".mpd") -> 50
            pathOnly.endsWith(".flv") -> 40
            else -> 0
        }
    }
}
