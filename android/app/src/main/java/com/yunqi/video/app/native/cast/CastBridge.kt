package com.yunqi.video.app.native.cast

import android.content.Context
import com.yunqi.video.app.DlnaCastManager
import com.yunqi.video.app.DlnaProxyServer
import com.yunqi.video.app.native.data.Prefs
import org.json.JSONArray
import org.json.JSONObject

/**
 * 把现有的 [DlnaCastManager] / [DlnaProxyServer]（Java 实现）包成 Kotlin 协程友好的 API，
 * 让原生 Compose 屏直接复用，不重写 SSDP / SOAP 这一坨。
 *
 * v1.0.52+ 新增：
 *   - 上次成功投屏的设备记忆，扫描结果里自动置顶
 *   - 投屏失败后自动重试（DlnaCastManager.push 内部已含 3 次重试）
 */
class CastBridge(private val context: Context) {
    private val manager = DlnaCastManager(context)
    private val proxy = DlnaProxyServer()
    private val prefs by lazy { Prefs.get(context) }

    data class Device(val id: String, val name: String, val location: String, val recent: Boolean = false)

    fun scan(): Result<List<Device>> = runCatching {
        val raw = manager.scanDevices()
        val obj = JSONObject(raw)
        val arr: JSONArray = obj.optJSONArray("devices") ?: JSONArray()
        val lastId = prefs.lastCastDeviceId
        val list = (0 until arr.length()).map { i ->
            val d = arr.getJSONObject(i)
            val id = d.optString("id")
            Device(
                id = id,
                name = d.optString("name").ifBlank { "未命名设备" },
                location = d.optString("location"),
                recent = id.isNotBlank() && id == lastId
            )
        }
        // 上次用过的设备置顶
        list.sortedByDescending { it.recent }
    }

    fun cast(deviceId: String, mediaUrl: String, title: String, mimeType: String, headers: Map<String, String>): Result<Unit> =
        runCatching {
            require(mediaUrl.isNotBlank()) { "还没有获取到可投屏的视频流" }
            require(DlnaCastManager.isCastableParserOutput(mediaUrl)) {
                "只能投屏默认 A 解析后的视频流，不能直接投屏官方页面"
            }
            val resolvedMimeType = mimeType
                .takeUnless { it.isBlank() || it.equals("application/octet-stream", ignoreCase = true) }
                ?: guessMimeType(mediaUrl)
            val referer = headerValue(headers, "Referer")
            val userAgent = headerValue(headers, "User-Agent")
            val cookie = headerValue(headers, "Cookie")
            val requiresProxy = referer.isNotBlank() || cookie.isNotBlank() || userAgent.isNotBlank()
            val proxyUrl = proxy.prepare(
                mediaUrl,
                resolvedMimeType,
                referer,
                userAgent,
                cookie,
                manager.getDeviceHost(deviceId),
            )
            val payload = JSONObject().apply {
                put("deviceId", deviceId)
                put("proxyUrl", proxyUrl)
                put("mediaUrl", mediaUrl)
                put("directMediaUrl", mediaUrl)
                put("title", title)
                put("mimeType", resolvedMimeType)
                put("referer", referer)
                put("userAgent", userAgent)
                put("cookie", cookie)
                put("requiresProxyVerification", requiresProxy)
            }
            val resp = JSONObject(manager.castToDevice(payload.toString()))
            if (!resp.optBoolean("ok", false)) error(resp.optString("message", "投屏失败"))
            if (resp.optString("transport") == "direct") proxy.stop()
            // 投屏成功后记住设备
            prefs.lastCastDeviceId = deviceId
            prefs.lastCastDeviceName = resp.optJSONObject("device")?.optString("name").orEmpty()
        }.onFailure {
            proxy.stop()
        }

    fun stop(deviceId: String): Result<Unit> = runCatching {
        val response = JSONObject(manager.stopDevice(JSONObject().put("deviceId", deviceId).toString()))
        if (!response.optBoolean("ok", false)) error(response.optString("message", "停止投屏失败"))
        Unit
    }.also {
        proxy.stop()
    }

    fun control(deviceId: String, action: String, value: Long = 0L): Result<Unit> = runCatching {
        val payload = JSONObject().put("deviceId", deviceId).put("action", action).put("value", value)
        val response = JSONObject(manager.controlDevice(payload.toString()))
        if (!response.optBoolean("ok", false)) error(response.optString("message", "投屏设备没有响应"))
        Unit
    }

    private fun headerValue(headers: Map<String, String>, name: String): String =
        headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value.orEmpty()

    private fun guessMimeType(url: String): String {
        val lower = url.lowercase()
        return when {
            lower.contains(".m3u8") || lower.contains("type=m3u8") -> "application/vnd.apple.mpegurl"
            lower.contains(".m4v") -> "video/x-m4v"
            lower.contains(".flv") -> "video/x-flv"
            lower.contains(".webm") -> "video/webm"
            lower.contains(".mkv") -> "video/x-matroska"
            else -> "video/mp4"
        }
    }
}
