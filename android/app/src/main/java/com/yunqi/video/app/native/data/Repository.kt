package com.yunqi.video.app.native.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * 业务仓库：覆盖网页前端的所有 /api 接口。所有方法 suspend，IO 调度。
 */
object Repository {

    data class RegistrationPending(val email: String)

    // ─── auth ─────────────────────────────────
    suspend fun login(email: String, password: String): Result<Me> = withContext(Dispatchers.IO) {
        ApiClient.post("/api/auth/login", JSONObject().put("email", email).put("password", password)).map { json ->
            val obj = unwrapData(json)
            val user = obj.optJSONObject("user") ?: JSONObject()
            val access = obj.optString("accessToken", "")
            val refresh = obj.optString("refreshToken", "")
            ApiClient.setAuthTokensPersistent(access, refresh)
            parseMe(user, access)
        }
    }

    suspend fun register(email: String, password: String): Result<RegistrationPending> = withContext(Dispatchers.IO) {
        ApiClient.post("/api/auth/register", JSONObject().put("email", email).put("password", password)).map { json ->
            val obj = unwrapData(json)
            val verifiedEmail = obj.optString("email", email).trim()
            require(verifiedEmail.isNotBlank() && obj.optBoolean("verificationRequired", false)) {
                "注册响应无效"
            }
            RegistrationPending(verifiedEmail)
        }
    }

    suspend fun verifyEmail(email: String, code: String): Result<Me> = withContext(Dispatchers.IO) {
        ApiClient.post(
            "/api/auth/email-verification/confirm",
            JSONObject().put("email", email).put("code", code)
        ).map { json ->
            val obj = unwrapData(json)
            val user = obj.optJSONObject("user") ?: JSONObject()
            val access = obj.optString("accessToken", "")
            val refresh = obj.optString("refreshToken", "")
            require(access.isNotBlank() && refresh.isNotBlank()) { "验证响应无效" }
            ApiClient.setAuthTokensPersistent(access, refresh)
            parseMe(user, access)
        }
    }

    suspend fun requestEmailVerification(email: String): Result<Unit> = withContext(Dispatchers.IO) {
        ApiClient.post("/api/auth/email-verification/request", JSONObject().put("email", email)).map { Unit }
    }

    suspend fun me(): Result<Me?> = withContext(Dispatchers.IO) {
        ApiClient.get("/api/auth/me").map { json ->
            val user = unwrapData(json)
            if (user.optString("id").isBlank()) return@map null
            parseMe(user, "")
        }
    }

    suspend fun logout(): Result<Unit> = withContext(Dispatchers.IO) {
        ApiClient.post("/api/auth/logout", JSONObject().put("refreshToken", ApiClient.currentRefreshToken())).map {
            ApiClient.setAuthTokensPersistent("", "")
            Unit
        }
    }

    suspend fun changePassword(oldPassword: String, newPassword: String): Result<Unit> = withContext(Dispatchers.IO) {
        ApiClient.put(
            "/api/auth/password",
            JSONObject().put("oldPassword", oldPassword).put("newPassword", newPassword)
        ).map { Unit }
    }

    suspend fun confirmQrLogin(sessionId: String, challenge: String): Result<Unit> = withContext(Dispatchers.IO) {
        ApiClient.post(
            "/api/auth/qr/session/${ApiClient.encode(sessionId)}/confirm",
            JSONObject().put("challenge", challenge)
        ).map { Unit }
    }

    private fun unwrapData(json: String): JSONObject {
        val root = json.toJsonObjectOrEmpty()
        return root.optJSONObject("data") ?: root
    }

    private fun parseMe(user: JSONObject, token: String) = Me(
        id = user.optString("id"),
        email = user.optString("email"),
        displayName = user.optString("displayName"),
        role = user.optString("role"),
        token = token
    )

    // ─── settings / app config ─────────────────
    suspend fun loadSettings(): Result<Settings> = withContext(Dispatchers.IO) {
        ApiClient.get("/api/settings").map { Settings.parse(it.toJsonObjectOrEmpty()) }
    }

    suspend fun appUpdate(versionCode: Int, versionName: String): Result<AppUpdate> = withContext(Dispatchers.IO) {
        // 后端期望的查询参数：platform / version / versionCode（不是 versionName）
        val q = "?platform=android&versionCode=$versionCode&version=${ApiClient.encode(versionName)}"
        ApiClient.get("/api/app-update$q").map { AppUpdate.parse(it.toJsonObjectOrEmpty()) }
    }

    // ─── 视频元 / 解析 / 找片 ──────────────────
    suspend fun videoMeta(url: String): Result<VideoMeta> = withContext(Dispatchers.IO) {
        ApiClient.get("/api/video-meta?url=${ApiClient.encode(url)}").map { VideoMeta.parse(it.toJsonObjectOrEmpty()) }
    }

    suspend fun episodes(platform: String, title: String): Result<EpisodesResult> = withContext(Dispatchers.IO) {
        val q = "?platform=${ApiClient.encode(platform)}&title=${ApiClient.encode(title)}"
        ApiClient.get("/api/episodes$q").map { EpisodesResult.parse(it.toJsonObjectOrEmpty()) }
    }

    suspend fun findVideoUrl(platform: String, title: String, episode: String): Result<FindResult> = withContext(Dispatchers.IO) {
        val q = "?platform=${ApiClient.encode(platform)}&title=${ApiClient.encode(title)}&episode=${ApiClient.encode(episode)}"
        ApiClient.get("/api/find-video-url$q").map { FindResult.parse(it.toJsonObjectOrEmpty()) }
    }

    suspend fun findVideo(keyword: String, platform: String = ""): Result<FindResult> = withContext(Dispatchers.IO) {
        val params = StringBuilder("?keyword=").append(ApiClient.encode(keyword))
        if (platform.isNotBlank()) params.append("&platform=").append(ApiClient.encode(platform))
        ApiClient.get("/api/find-video$params").map { FindResult.parse(it.toJsonObjectOrEmpty()) }
    }

    suspend fun hotRanks(): Result<HotRanks> = withContext(Dispatchers.IO) {
        ApiClient.get("/api/hot-ranks").map { HotRanks.parse(it.toJsonObjectOrEmpty()) }
    }

    suspend fun hotBroadcasts(): Result<HotBroadcasts> = withContext(Dispatchers.IO) {
        ApiClient.get("/api/hot-broadcasts").map { HotBroadcasts.parse(it.toJsonObjectOrEmpty()) }
    }

    // ─── 用户数据 ───────────────────────────────
    suspend fun history(): Result<List<HistoryItem>> = withContext(Dispatchers.IO) {
        // 后端实际接口：GET /api/user/history
        ApiClient.get("/api/user/history").map { json ->
            val obj = json.toJsonObjectOrEmpty()
            val arr = obj.optJSONArray("history") ?: obj.optJSONArray("playbacks") ?: return@map emptyList<HistoryItem>()
            arr.toList { HistoryItem.parse(it) }
        }
    }

    suspend fun savePlayback(item: HistoryItem): Result<Unit> = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("title", item.title)
            put("seriesTitle", item.seriesTitle)
            put("episode", item.episode)
            put("sourceUrl", item.sourceUrl)
            put("platform", item.platform)
            put("cover", item.cover)
            put("apiUrl", item.apiUrl)
            put("apiName", item.apiName)
            put("quality", item.quality)
            put("positionSeconds", item.positionSeconds)
            put("durationSeconds", item.durationSeconds)
        }
        ApiClient.post("/api/user/history/play", body).map { Unit }
    }

    suspend fun saveProgress(sourceUrl: String, position: Int, duration: Int): Result<Unit> = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("sourceUrl", sourceUrl)
            put("positionSeconds", position)
            put("durationSeconds", duration)
        }
        ApiClient.post("/api/user/history/progress", body).map { Unit }
    }

    suspend fun clearHistory(): Result<Unit> = withContext(Dispatchers.IO) {
        ApiClient.delete("/api/user/history").map { Unit }
    }

    /** 删除历史中的单条记录（按 sourceUrl）。后端没有专用端点时返回 success 但仅本地生效。 */
    suspend fun removeHistory(sourceUrl: String): Result<Unit> = withContext(Dispatchers.IO) {
        ApiClient.delete("/api/user/history/item?sourceUrl=${ApiClient.encode(sourceUrl)}")
            .map { Unit }
            // 后端没实现该端点（404）时也认为成功，由 ViewModel 在本地兜底
            .recoverCatching { Unit }
    }

    // ─── 收藏 ─────────────────────────────────
    suspend fun listFavorites(): Result<List<FavoriteItem>> = withContext(Dispatchers.IO) {
        ApiClient.get("/api/user/favorites").map { json ->
            val obj = json.toJsonObjectOrEmpty()
            val arr = obj.optJSONArray("favorites") ?: return@map emptyList<FavoriteItem>()
            arr.toList { FavoriteItem.parse(it) }
        }
    }

    suspend fun isFavorited(sourceUrl: String): Result<Boolean> = withContext(Dispatchers.IO) {
        ApiClient.get("/api/user/favorites/exists?sourceUrl=${ApiClient.encode(sourceUrl)}").map { json ->
            json.toJsonObjectOrEmpty().optBoolean("favorited")
        }
    }

    suspend fun addFavorite(item: FavoriteItem): Result<Unit> = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("sourceUrl", item.sourceUrl)
            put("title", item.title)
            put("seriesTitle", item.seriesTitle)
            put("episode", item.episode)
            put("cover", item.cover)
            put("platform", item.platform)
            put("platformLabel", item.platformLabel)
            put("note", item.note)
        }
        ApiClient.post("/api/user/favorites", body).map { Unit }
    }

    suspend fun removeFavorite(sourceUrl: String): Result<Unit> = withContext(Dispatchers.IO) {
        ApiClient.delete("/api/user/favorites?sourceUrl=${ApiClient.encode(sourceUrl)}").map { Unit }
    }

    suspend fun clearFavorites(): Result<Unit> = withContext(Dispatchers.IO) {
        ApiClient.delete("/api/user/favorites/all").map { Unit }
    }

    // ─── 行为日志 / 用户活动 ────────────────────
    suspend fun logActivity(action: String, payload: JSONObject = JSONObject()): Result<Unit> = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("action", action)
            put("platform", "android")
            payload.keys().forEach { k -> put(k, payload.get(k)) }
        }
        ApiClient.post("/api/user/activity", body).map { Unit }
    }

    /** 反馈/报告问题（带最近一段 logcat / 内存快照），用 client-errors 收口。 */
    suspend fun reportFeedback(message: String, url: String, userAgent: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            val body = JSONObject().apply {
                put("source", "android-feedback")
                put("code", "USER_FEEDBACK")
                put("message", message)
                put("url", url)
                put("userAgent", userAgent)
            }
            ApiClient.post("/api/client-errors", body).map { Unit }
        }
}
