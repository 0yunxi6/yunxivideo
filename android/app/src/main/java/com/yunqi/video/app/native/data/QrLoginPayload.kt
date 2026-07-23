package com.yunqi.video.app.native.data

import android.net.Uri

data class QrLoginPayload(val sessionId: String, val challenge: String) {
    companion object {
        fun parse(raw: String?): QrLoginPayload? {
            if (raw.isNullOrBlank()) return null
            val uri = runCatching { Uri.parse(raw.trim()) }.getOrNull() ?: return null
            if (uri.scheme != "yunqi" || uri.host != "login") return null
            val sessionId = uri.getQueryParameter("session")?.trim().orEmpty()
            val challenge = uri.getQueryParameter("challenge")?.trim().orEmpty()
            if (sessionId.length !in 8..128 || challenge.length !in 32..128) return null
            return QrLoginPayload(sessionId, challenge)
        }
    }
}
