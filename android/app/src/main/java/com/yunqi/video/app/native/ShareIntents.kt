package com.yunqi.video.app.native

import android.content.Intent
import android.net.Uri

/**
 * 解析外部 ACTION_SEND / ACTION_VIEW Intent 中的视频链接。
 *
 *  - 微信「复制链接」分享 → ACTION_SEND, EXTRA_TEXT = "云栖VIP《xxx》https://v.qq.com/..."
 *  - 浏览器长按视频链接「分享到」 → ACTION_SEND, EXTRA_TEXT = "https://..."
 *  - 自家深链 yunqi-video://open?url=xxx → ACTION_VIEW, data
 */
object ShareIntents {

    data class IncomingTarget(val sourceUrl: String, val title: String)

    fun parse(intent: Intent?): IncomingTarget? {
        intent ?: return null
        return when (intent.action) {
            Intent.ACTION_SEND -> handleSend(intent)
            Intent.ACTION_VIEW -> handleView(intent)
            else -> null
        }
    }

    private fun handleSend(intent: Intent): IncomingTarget? {
        val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
        if (text.isEmpty()) return null
        val url = extractFirstHttpUrl(text) ?: return null
        val titleGuess = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim().orEmpty().ifBlank {
            text.replace(url, "").trim().take(40)
        }
        return IncomingTarget(sourceUrl = url, title = titleGuess)
    }

    private fun handleView(intent: Intent): IncomingTarget? {
        val data: Uri = intent.data ?: return null
        if (data.scheme.equals("yunqi-video", ignoreCase = true)) {
            val url = data.getQueryParameter("url")?.trim().orEmpty()
            if (url.isBlank()) return null
            val title = data.getQueryParameter("title")?.trim().orEmpty()
            return IncomingTarget(sourceUrl = url, title = title)
        }
        if (data.scheme == "http" || data.scheme == "https") {
            return IncomingTarget(sourceUrl = data.toString(), title = "")
        }
        return null
    }

    private fun extractFirstHttpUrl(text: String): String? {
        val regex = Regex("""https?://[\w\-._~:/?#\[\]@!\$&'()*+,;=%]+""", RegexOption.IGNORE_CASE)
        return regex.find(text)?.value
    }
}
