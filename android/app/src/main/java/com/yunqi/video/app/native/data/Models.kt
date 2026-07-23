package com.yunqi.video.app.native.data

import org.json.JSONArray
import org.json.JSONObject

/** UI 数据模型：与后端 record 一一对齐。 */

data class ParserApi(val name: String, val url: String, val id: String = "") {
    fun fullUrl(target: String): String {
        if (id.isBlank()) return url + ApiClient.encode(target)
        val base = ApiClient.baseUrl().trimEnd('/')
        return "$base/api/resolve/proxy?sourceId=${ApiClient.encode(id)}&videoUrl=${ApiClient.encode(target)}"
    }
}

data class SupportedPlatform(val name: String, val url: String, val status: String)

data class Settings(
    val parserApis: List<ParserApi> = emptyList(),
    val supportedPlatforms: List<SupportedPlatform> = emptyList()
) {
    companion object {
        fun parse(json: JSONObject): Settings {
            val apis = json.optJSONArray("parserApis")?.toList {
                ParserApi(it.optString("name"), it.optString("url"), it.optString("id"))
            } ?: emptyList()
            val plats = json.optJSONArray("supportedPlatforms")?.toList {
                SupportedPlatform(it.optString("name"), it.optString("url"), it.optString("status"))
            } ?: emptyList()
            return Settings(apis, plats)
        }
    }
}

data class Me(
    val id: String,
    val email: String,
    val displayName: String,
    val role: String,
    val token: String
) {
    val username: String
        get() {
            val candidate = displayName.trim()
            if (candidate.isNotBlank() && candidate.any { it != '?' }) return candidate
            val emailName = email.substringBefore('@').trim()
            return emailName.takeUnless { it.isBlank() || it.all { char -> char == '?' } }.orEmpty()
        }
}

data class HistoryItem(
    val id: String,
    val title: String,
    val seriesTitle: String,
    val episode: String,
    val sourceUrl: String,
    val platform: String,
    val cover: String,
    val playCount: Int,
    val time: Long,
    val positionSeconds: Int = 0,
    val durationSeconds: Int = 0,
    val progressPercent: Int = 0,
    val apiUrl: String = "",
    val apiName: String = "",
    val quality: String = "auto"
) {
    val displayName: String get() {
        val base = if (seriesTitle.isNotBlank()) seriesTitle else title
        return if (base.isNotBlank() && episode.isNotBlank()) "$base · $episode" else (base.ifBlank { episode.ifBlank { sourceUrl } })
    }
    companion object {
        fun parse(item: JSONObject) = HistoryItem(
            id = item.optString("id"),
            title = item.optString("title"),
            seriesTitle = item.optString("seriesTitle"),
            episode = item.optString("episode"),
            sourceUrl = item.optString("sourceUrl"),
            platform = item.optString("platformLabel").ifBlank { item.optString("platform") },
            cover = item.optString("cover"),
            playCount = item.optInt("playCount", 1),
            time = item.optLong("time"),
            positionSeconds = item.optInt("positionSeconds"),
            durationSeconds = item.optInt("durationSeconds"),
            progressPercent = item.optInt("progressPercent"),
            apiUrl = item.optString("apiUrl"),
            apiName = item.optString("apiName"),
            quality = item.optString("quality").ifBlank { "auto" }
        )
    }
}

data class Candidate(
    val url: String,
    val title: String,
    val episode: String,
    val cover: String,
    val source: String,
    val platform: String = "",
    val score: Int = 0
) {
    val displayName: String get() = (if (title.isNotBlank()) title else url) + (if (episode.isNotBlank()) " · $episode" else "")
}

data class FindResult(
    val ok: Boolean,
    val platform: String,
    val title: String,
    val url: String,
    val episode: String,
    val cover: String,
    val candidates: List<Candidate>,
    val message: String
) {
    companion object {
        fun parse(json: JSONObject): FindResult {
            val candidates = json.optJSONArray("candidates")?.toList {
                Candidate(
                    url = it.optString("url"),
                    title = it.optString("title"),
                    episode = it.optString("episode"),
                    cover = it.optString("cover"),
                    source = it.optString("source"),
                    platform = it.optString("platform"),
                    score = it.optInt("score")
                )
            } ?: emptyList()
            return FindResult(
                ok = json.optBoolean("ok"),
                platform = json.optString("platform"),
                title = json.optString("title"),
                url = json.optString("url"),
                episode = json.optString("episode"),
                cover = json.optString("cover"),
                candidates = candidates,
                message = json.optString("message")
            )
        }
    }
}

data class Episode(
    val url: String,
    val title: String,
    val episode: String,
    val cover: String,
    val source: String,
    val kind: String,
    val episodeNumber: Int,
    val totalEpisodes: Int
) {
    val label: String get() = if (episode.isNotBlank()) episode else if (episodeNumber > 0) "第 $episodeNumber 集" else title
}

data class EpisodesResult(
    val ok: Boolean,
    val platform: String,
    val title: String,
    val total: Int,
    val items: List<Episode>,
    val message: String
) {
    companion object {
        fun parse(json: JSONObject): EpisodesResult {
            val items = json.optJSONArray("episodes")?.toList {
                Episode(
                    url = it.optString("url"),
                    title = it.optString("title"),
                    episode = it.optString("episode"),
                    cover = it.optString("cover"),
                    source = it.optString("source"),
                    kind = it.optString("kind"),
                    episodeNumber = it.optInt("episodeNumber"),
                    totalEpisodes = it.optInt("totalEpisodes")
                )
            } ?: emptyList()
            return EpisodesResult(
                ok = json.optBoolean("ok"),
                platform = json.optString("platform"),
                title = json.optString("title"),
                total = json.optInt("total"),
                items = items,
                message = json.optString("message")
            )
        }
    }
}

data class VideoMeta(val title: String, val episode: String, val cover: String) {
    companion object {
        fun parse(json: JSONObject) = VideoMeta(
            title = json.optString("title"),
            episode = json.optString("episode"),
            cover = json.optString("cover")
        )
    }
}

data class HotRankItem(
    val id: String,
    val title: String,
    val subtitle: String,
    val url: String,
    val cover: String,
    val category: String,
    val platform: String,
    val heat: String,
    val rank: Int
)

data class HotRankCategory(val key: String, val name: String, val items: List<HotRankItem>)

data class HotRanks(val ok: Boolean, val platform: String, val categories: List<HotRankCategory>, val message: String) {
    companion object {
        fun parse(json: JSONObject): HotRanks {
            val cats = json.optJSONArray("categories")?.toList { cat ->
                HotRankCategory(
                    key = cat.optString("key"),
                    name = cat.optString("name"),
                    items = cat.optJSONArray("items")?.toList { item ->
                        HotRankItem(
                            id = item.optString("id"),
                            title = item.optString("title"),
                            subtitle = item.optString("subtitle"),
                            url = item.optString("url"),
                            cover = item.optString("cover"),
                            category = item.optString("category"),
                            platform = item.optString("platform"),
                            heat = item.optString("heat"),
                            rank = item.optInt("rank")
                        )
                    } ?: emptyList()
                )
            } ?: emptyList()
            return HotRanks(
                ok = json.optBoolean("ok"),
                platform = json.optString("platform"),
                categories = cats,
                message = json.optString("message")
            )
        }
    }
}

data class HotBroadcasts(val ok: Boolean, val platform: String, val title: String, val items: List<HotRankItem>) {
    companion object {
        fun parse(json: JSONObject): HotBroadcasts {
            val items = json.optJSONArray("items")?.toList {
                HotRankItem(
                    id = it.optString("id"),
                    title = it.optString("title"),
                    subtitle = it.optString("subtitle"),
                    url = it.optString("url"),
                    cover = it.optString("cover"),
                    category = it.optString("category"),
                    platform = it.optString("platform"),
                    heat = it.optString("heat"),
                    rank = it.optInt("rank")
                )
            } ?: emptyList()
            return HotBroadcasts(
                ok = json.optBoolean("ok"),
                platform = json.optString("platform"),
                title = json.optString("title").ifBlank { "重磅热播" },
                items = items
            )
        }
    }
}

data class AppUpdate(
    val ok: Boolean,
    val currentVersion: String,
    val currentVersionCode: Int,
    val latestVersion: String,
    val latestVersionCode: Int,
    val hasUpdate: Boolean,
    val forceUpdate: Boolean,
    val title: String,
    val message: String,
    val changelog: List<String>,
    val downloadUrl: String,
    val fileSize: Long,
    val publishedAt: String
) {
    companion object {
        fun parse(json: JSONObject) = AppUpdate(
            ok = json.optBoolean("ok"),
            currentVersion = json.optString("currentVersion"),
            currentVersionCode = json.optInt("currentVersionCode"),
            latestVersion = json.optString("latestVersion"),
            latestVersionCode = json.optInt("latestVersionCode"),
            hasUpdate = json.optBoolean("hasUpdate"),
            forceUpdate = json.optBoolean("forceUpdate"),
            title = json.optString("title"),
            message = json.optString("message"),
            changelog = json.optJSONArray("changelog")?.let { arr -> (0 until arr.length()).map { arr.optString(it) } } ?: emptyList(),
            downloadUrl = json.optString("downloadUrl"),
            fileSize = json.optLong("fileSize"),
            publishedAt = json.optString("publishedAt")
        )
    }
}

internal inline fun <T> JSONArray.toList(map: (JSONObject) -> T): List<T> {
    val out = ArrayList<T>(length())
    for (i in 0 until length()) out.add(map(getJSONObject(i)))
    return out
}


data class FavoriteItem(
    val id: Long = 0L,
    val sourceUrl: String,
    val title: String,
    val seriesTitle: String = "",
    val episode: String = "",
    val cover: String = "",
    val platform: String = "",
    val platformLabel: String = "",
    val note: String = "",
    val createdAt: Long = 0L
) {
    val displayName: String get() {
        val base = if (seriesTitle.isNotBlank()) seriesTitle else title
        return if (base.isNotBlank() && episode.isNotBlank()) "$base · $episode" else (base.ifBlank { episode.ifBlank { sourceUrl } })
    }
    companion object {
        fun parse(item: JSONObject) = FavoriteItem(
            id = item.optLong("id"),
            sourceUrl = item.optString("sourceUrl"),
            title = item.optString("title"),
            seriesTitle = item.optString("seriesTitle"),
            episode = item.optString("episode"),
            cover = item.optString("cover"),
            platform = item.optString("platform"),
            platformLabel = item.optString("platformLabel"),
            note = item.optString("note"),
            createdAt = item.optLong("createdAt")
        )
    }
}
