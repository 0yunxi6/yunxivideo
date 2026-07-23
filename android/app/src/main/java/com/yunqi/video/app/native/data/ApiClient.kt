package com.yunqi.video.app.native.data

import com.yunqi.video.app.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/**
 * 云栖Video 原生客户端的纯函数 HTTP 客户端。
 *
 * 不引第三方网络库（Retrofit / OkHttp）以保持包体积小。
 * 全部 IO 必须在协程的 IO 线程里调用。
 */
object ApiClient {
    private val DEFAULT_BASE_URL = BuildConfig.APP_BASE_URL
    private const val TIMEOUT_MS = 12_000

    @Volatile
    private var sessionToken: String = ""
    @Volatile
    private var refreshToken: String = ""

    fun setSessionToken(token: String) {
        sessionToken = token.trim()
    }

    /** 用 Application 注入持久化层。bootstrap 时调用一次即可。 */
    fun attachPersistence(
        accessLoader: () -> String,
        refreshLoader: () -> String,
        saver: (String, String) -> Unit
    ) {
        sessionToken = accessLoader().trim()
        refreshToken = refreshLoader().trim()
        persistSaver = saver
    }

    private var persistSaver: ((String, String) -> Unit)? = null

    fun setSessionTokenPersistent(token: String) {
        sessionToken = token.trim()
        persistSaver?.invoke(sessionToken, refreshToken)
    }

    fun setAuthTokensPersistent(access: String, refresh: String) {
        sessionToken = access.trim()
        refreshToken = refresh.trim()
        persistSaver?.invoke(sessionToken, refreshToken)
    }

    fun currentRefreshToken(): String = refreshToken

    fun baseUrl(): String = DEFAULT_BASE_URL

    /** GET 任意路径，返回原始字符串 body。 */
    fun get(path: String): Result<String> = request("GET", path, null)

    /** POST JSON。 */
    fun post(path: String, body: JSONObject): Result<String> = request("POST", path, body.toString())

    /** PUT JSON。 */
    fun put(path: String, body: JSONObject): Result<String> = request("PUT", path, body.toString())

    /** DELETE。 */
    fun delete(path: String): Result<String> = request("DELETE", path, null)

    private fun request(method: String, path: String, body: String?, allowRefresh: Boolean = true): Result<String> {
        val urlText = if (path.startsWith("http")) path else baseUrl() + path
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(urlText).openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                useCaches = false
                instanceFollowRedirects = true
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", "YunqiVideoNative/1.0")
                if (sessionToken.isNotEmpty()) {
                    setRequestProperty("Authorization", "Bearer $sessionToken")
                    setRequestProperty("Cookie", "yunqi_session=$sessionToken")
                }
                if (body != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    val bytes = body.toByteArray(StandardCharsets.UTF_8)
                    setFixedLengthStreamingMode(bytes.size)
                    outputStream.use { it.write(bytes) }
                }
            }
            val status = connection.responseCode
            val stream = if (status >= 400) connection.errorStream else connection.inputStream
            val text = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() } ?: ""
            if (status in 200..299) {
                Result.success(text)
            } else if (status == 401 && allowRefresh && refreshToken.isNotBlank() && refreshSession()) {
                request(method, path, body, false)
            } else {
                Result.failure(IOExceptionLite("HTTP $status: ${snippet(text)}"))
            }
        } catch (error: Exception) {
            Result.failure(error)
        } finally {
            connection?.disconnect()
        }
    }

    @Synchronized
    private fun refreshSession(): Boolean {
        val token = refreshToken
        if (token.isBlank()) return false
        var connection: HttpURLConnection? = null
        return try {
            val bytes = JSONObject().put("refreshToken", token).toString().toByteArray(StandardCharsets.UTF_8)
            connection = (URL(baseUrl() + "/api/auth/refresh").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                doOutput = true
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                setFixedLengthStreamingMode(bytes.size)
                outputStream.use { it.write(bytes) }
            }
            if (connection.responseCode !in 200..299) {
                setAuthTokensPersistent("", "")
                false
            } else {
                val raw = connection.inputStream.bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
                val envelope = raw.toJsonObjectOrEmpty()
                val data = envelope.optJSONObject("data") ?: envelope
                val nextAccess = data.optString("accessToken")
                val nextRefresh = data.optString("refreshToken")
                if (nextAccess.isBlank() || nextRefresh.isBlank()) false
                else {
                    setAuthTokensPersistent(nextAccess, nextRefresh)
                    true
                }
            }
        } catch (_: Exception) {
            false
        } finally {
            connection?.disconnect()
        }
    }

    private fun snippet(text: String): String =
        if (text.length <= 200) text else text.substring(0, 200) + "…"

    fun encode(value: String): String =
        URLEncoder.encode(value, "UTF-8").replace("+", "%20")

    class IOExceptionLite(message: String) : Exception(message)
}

/** 解析返回 body 为 JSONObject，失败时返回空对象（不抛异常，UI 层做容错）。 */
fun String.toJsonObjectOrEmpty(): JSONObject = runCatching { JSONObject(this) }.getOrElse { JSONObject() }

/** 解析返回 body 为 JSONArray，失败返回空数组。 */
fun String.toJsonArrayOrEmpty(): JSONArray = runCatching { JSONArray(this) }.getOrElse { JSONArray() }
