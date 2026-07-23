package com.yunqi.video.app.native.data

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/**
 * 追更条目。一部剧。
 *
 * 字段说明：
 *  - lastSeenTotal: 用户上次看到这部剧时已知的总集数。用来对比"现在最新集数"判断是否有更新。
 *  - latestTotal: 服务端最近一次扫描到的最新集数（每次启动 app 后台扫描会刷新）。
 *  - hasUpdate: latestTotal > lastSeenTotal 时为 true，列表项会显示"更新到第 N 集"红角标。
 *  - lastCheckAt: 上次扫描时间戳，避免短时间内重复扫。
 */
data class FollowItem(
    val sourceUrl: String,
    val title: String,
    val seriesTitle: String,
    val cover: String,
    val platform: String,
    /** 用户加入追更时该剧已有的集数 */
    val lastSeenTotal: Int = 0,
    /** 后台扫描出来的最新集数（0 = 未扫描过） */
    val latestTotal: Int = 0,
    /** true 表示有用户没看过的新集 */
    val hasUpdate: Boolean = false,
    val lastCheckAt: Long = 0L,
    val createdAt: Long = System.currentTimeMillis()
) {
    val displayName: String
        get() = seriesTitle.ifBlank { title }.ifBlank { sourceUrl }

    fun toJson(): JSONObject = JSONObject().apply {
        put("sourceUrl", sourceUrl)
        put("title", title)
        put("seriesTitle", seriesTitle)
        put("cover", cover)
        put("platform", platform)
        put("lastSeenTotal", lastSeenTotal)
        put("latestTotal", latestTotal)
        put("hasUpdate", hasUpdate)
        put("lastCheckAt", lastCheckAt)
        put("createdAt", createdAt)
    }

    companion object {
        fun fromJson(o: JSONObject): FollowItem = FollowItem(
            sourceUrl = o.optString("sourceUrl"),
            title = o.optString("title"),
            seriesTitle = o.optString("seriesTitle"),
            cover = o.optString("cover"),
            platform = o.optString("platform"),
            lastSeenTotal = o.optInt("lastSeenTotal"),
            latestTotal = o.optInt("latestTotal"),
            hasUpdate = o.optBoolean("hasUpdate"),
            lastCheckAt = o.optLong("lastCheckAt"),
            createdAt = o.optLong("createdAt")
        )
    }
}

/**
 * 追更列表本地持久化。SP，JSON 数组。
 * 列表 < 50 条，SP 完全够用。
 */
class FollowStore private constructor(private val sp: SharedPreferences) {

    fun loadAll(): List<FollowItem> {
        val raw = sp.getString(KEY, "[]") ?: "[]"
        return runCatching {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { FollowItem.fromJson(arr.getJSONObject(it)) }
                .sortedByDescending { it.createdAt }
        }.getOrDefault(emptyList())
    }

    fun saveAll(list: List<FollowItem>) {
        val arr = JSONArray()
        list.forEach { arr.put(it.toJson()) }
        sp.edit().putString(KEY, arr.toString()).apply()
    }

    fun isFollowed(sourceUrl: String): Boolean =
        loadAll().any { it.sourceUrl == sourceUrl }

    companion object {
        private const val NAME = "yunqi_following"
        private const val KEY = "follow_list"
        @Volatile private var INSTANCE: FollowStore? = null
        fun get(context: Context): FollowStore = INSTANCE ?: synchronized(this) {
            INSTANCE ?: FollowStore(context.applicationContext.getSharedPreferences(NAME, Context.MODE_PRIVATE))
                .also { INSTANCE = it }
        }
    }
}
