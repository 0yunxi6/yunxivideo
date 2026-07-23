package com.yunqi.video.app.native.parser

import com.yunqi.video.app.native.data.ParserApi
import java.net.URI
import java.util.Locale

/** Hard playback rules shared by the parser route and native player. */
object ParserPlaybackPolicy {
    private const val DEFAULT_LINE_NAME = "\u9ed8\u8ba4A"

    fun selectDefaultA(parsers: List<ParserApi>): ParserApi? {
        val configured = parsers.filter { it.id.isNotBlank() || it.url.isNotBlank() }
        configured.firstOrNull { normalizeName(it.name) == normalizeName(DEFAULT_LINE_NAME) }?.let { return it }
        return configured.singleOrNull()
    }

    fun validateParsedCandidate(
        officialPageUrl: String,
        parser: ParserApi,
        candidate: MediaCandidate,
    ): Result<MediaCandidate> {
        if (officialPageUrl.isBlank()) return Result.failure(IllegalArgumentException("官方页面地址为空"))
        if (parser.id.isBlank() && parser.url.isBlank()) {
            return Result.failure(IllegalStateException("默认A解析线路未配置"))
        }
        if (candidate.url.isBlank() || !isNativeMediaUrl(candidate.url)) {
            return Result.failure(IllegalStateException("解析线路未返回可播放媒体地址"))
        }
        if (sameUrl(candidate.url, officialPageUrl)) {
            return Result.failure(IllegalStateException("拒绝绕过解析接口播放官方页面"))
        }
        val candidateHost = host(candidate.url)
        val officialHost = host(officialPageUrl)
        if (candidateHost.isNotBlank() && candidateHost == officialHost) {
            return Result.failure(IllegalStateException("拒绝把官方页面域名当作解析媒体"))
        }
        if (candidateHost in OFFICIAL_PAGE_HOSTS) {
            return Result.failure(IllegalStateException("拒绝把官方页面域名当作解析媒体"))
        }
        val expectedParserPage = parser.fullUrl(officialPageUrl)
        if (candidate.parserPageUrl.isBlank() || !sameUrl(candidate.parserPageUrl, expectedParserPage)) {
            return Result.failure(IllegalStateException("解析结果缺少线路来源"))
        }
        if (candidate.sourceUrl.isNotBlank() && !sameUrl(candidate.sourceUrl, officialPageUrl)) {
            return Result.failure(IllegalStateException("解析结果与当前官方页面不匹配"))
        }
        return Result.success(candidate)
    }

    fun isNativeMediaUrl(url: String): Boolean {
        if (url.isBlank() || url.startsWith("blob:", true) || url.startsWith("data:", true)) return false
        val lower = url.lowercase(Locale.ROOT)
        val path = lower.substringBefore('?').substringBefore('#')
        return path.endsWith(".m3u8") || path.endsWith(".m3u") || path.endsWith(".mpd") ||
            path.endsWith(".mp4") || path.endsWith(".m4v") || path.endsWith(".flv") ||
            lower.contains(".m3u8") || lower.contains(".mpd")
    }

    private fun normalizeName(name: String): String =
        name.filterNot(Char::isWhitespace).lowercase(Locale.ROOT)

    private fun sameUrl(first: String, second: String): Boolean =
        first.trim().trimEnd('/') == second.trim().trimEnd('/')

    private fun host(url: String): String = runCatching {
        URI(url).host.orEmpty().lowercase(Locale.ROOT).removePrefix("www.")
    }.getOrDefault("")

    private val OFFICIAL_PAGE_HOSTS = setOf(
        "v.qq.com",
        "video.qq.com",
        "youku.com",
        "v.youku.com",
        "iqiyi.com",
        "m.iqiyi.com",
        "mgtv.com",
        "m.mgtv.com",
        "bilibili.com",
        "m.bilibili.com",
        "b23.tv",
    )
}
