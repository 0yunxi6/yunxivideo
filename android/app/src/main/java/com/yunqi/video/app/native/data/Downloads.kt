package com.yunqi.video.app.native.data

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/**
 * 视频下载任务。
 *
 * 注意：[mediaUrl] 是从 ParserSniffer 嗅到的真实媒体 URL（m3u8 / mpd / mp4），
 * [sourceUrl] 是用户最初点的网页地址（用于关联历史）。两者不同。
 */
data class DownloadTask(
    /** 任务 id：由 sourceUrl 加时间戳生成,稳定 key */
    val id: String,
    val sourceUrl: String,
    val title: String,
    val seriesTitle: String,
    val episode: String,
    val cover: String,
    val platform: String,
    val mediaUrl: String,
    /** "hls" / "mp4" / "unknown" */
    val mediaType: String,
    /** 本地保存路径（绝对） */
    val localFile: String,
    var status: DownloadStatus = DownloadStatus.PENDING,
    var totalBytes: Long = 0L,
    var downloadedBytes: Long = 0L,
    /** HLS 总分片数，0 = 未知 */
    var totalSegments: Int = 0,
    var downloadedSegments: Int = 0,
    /** 实时下载速度（字节/秒）。下载中才有意义。 */
    var speedBytesPerSec: Long = 0L,
    var errorMessage: String = "",
    val createdAt: Long = System.currentTimeMillis(),
    var finishedAt: Long = 0L
) {
    val percent: Int
        get() = when {
            status == DownloadStatus.DONE -> 100
            totalSegments > 0 -> (downloadedSegments * 100L / totalSegments).toInt().coerceIn(0, 100)
            totalBytes > 0L -> (downloadedBytes * 100L / totalBytes).toInt().coerceIn(0, 100)
            else -> 0
        }

    val displayName: String
        get() = if (seriesTitle.isNotBlank() && episode.isNotBlank())
            "$seriesTitle · $episode" else title.ifBlank { seriesTitle }.ifBlank { sourceUrl }

    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("sourceUrl", sourceUrl)
        put("title", title)
        put("seriesTitle", seriesTitle)
        put("episode", episode)
        put("cover", cover)
        put("platform", platform)
        put("mediaUrl", mediaUrl)
        put("mediaType", mediaType)
        put("localFile", localFile)
        put("status", status.name)
        put("totalBytes", totalBytes)
        put("downloadedBytes", downloadedBytes)
        put("totalSegments", totalSegments)
        put("downloadedSegments", downloadedSegments)
        put("speedBytesPerSec", speedBytesPerSec)
        put("errorMessage", errorMessage)
        put("createdAt", createdAt)
        put("finishedAt", finishedAt)
    }

    companion object {
        fun fromJson(json: JSONObject): DownloadTask = DownloadTask(
            id = json.optString("id"),
            sourceUrl = json.optString("sourceUrl"),
            title = json.optString("title"),
            seriesTitle = json.optString("seriesTitle"),
            episode = json.optString("episode"),
            cover = json.optString("cover"),
            platform = json.optString("platform"),
            mediaUrl = json.optString("mediaUrl"),
            mediaType = json.optString("mediaType"),
            localFile = json.optString("localFile"),
            status = runCatching { DownloadStatus.valueOf(json.optString("status", "PENDING")) }
                .getOrDefault(DownloadStatus.PENDING),
            totalBytes = json.optLong("totalBytes"),
            downloadedBytes = json.optLong("downloadedBytes"),
            totalSegments = json.optInt("totalSegments"),
            downloadedSegments = json.optInt("downloadedSegments"),
            speedBytesPerSec = json.optLong("speedBytesPerSec"),
            errorMessage = json.optString("errorMessage"),
            createdAt = json.optLong("createdAt"),
            finishedAt = json.optLong("finishedAt")
        )
    }
}

enum class DownloadStatus {
    /** 排队中 */
    PENDING,
    /** 嗅探/解析媒体 URL 中 */
    SNIFFING,
    /** 正在下载 */
    DOWNLOADING,
    /** 暂停（用户主动停） */
    PAUSED,
    /** 完成 */
    DONE,
    /** 失败 */
    FAILED
}

/**
 * 下载任务持久化（SP）。任务列表 < 100 条，SP 完全够用，不必上 Room。
 */
class DownloadStore private constructor(private val sp: SharedPreferences) {

    fun loadAll(): List<DownloadTask> {
        val raw = sp.getString(KEY_TASKS, "[]") ?: "[]"
        return runCatching {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { DownloadTask.fromJson(arr.getJSONObject(it)) }
        }.getOrDefault(emptyList())
    }

    fun saveAll(tasks: List<DownloadTask>) {
        val arr = JSONArray()
        tasks.forEach { arr.put(it.toJson()) }
        sp.edit().putString(KEY_TASKS, arr.toString()).apply()
    }

    companion object {
        private const val NAME = "yunqi_downloads"
        private const val KEY_TASKS = "tasks"
        @Volatile private var INSTANCE: DownloadStore? = null
        fun get(context: Context): DownloadStore = INSTANCE ?: synchronized(this) {
            INSTANCE ?: DownloadStore(context.applicationContext.getSharedPreferences(NAME, Context.MODE_PRIVATE))
                .also { INSTANCE = it }
        }
    }
}
