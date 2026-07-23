package com.yunqi.video.app.native.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.yunqi.video.app.BuildConfig
import com.yunqi.video.app.native.data.AppUpdate
import com.yunqi.video.app.native.data.EpisodesResult
import com.yunqi.video.app.native.data.FavoriteItem
import com.yunqi.video.app.native.data.FindResult
import com.yunqi.video.app.native.data.HistoryItem
import com.yunqi.video.app.native.data.HotBroadcasts
import com.yunqi.video.app.native.data.HotRanks
import com.yunqi.video.app.native.data.Me
import com.yunqi.video.app.native.data.ParserApi
import com.yunqi.video.app.native.data.Repository
import com.yunqi.video.app.native.data.Settings
import com.yunqi.video.app.native.data.VideoMeta
import com.yunqi.video.app.native.parser.ParserSniffer
import com.yunqi.video.app.native.parser.MediaCandidate
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.plus
import org.json.JSONObject

/**
 * 顶层 ViewModel：所有屏共享。没用 DI，单例 Repository + Sniffer。
 */
class AppViewModel(application: Application) : AndroidViewModel(application) {

    private val sniffer = ParserSniffer(application.applicationContext)

    /**
     * 协程异常兜底：把崩溃 stack trace 写到 Crash SP，下次启动 dialog 显示出来。
     * 没有这个的话，Repository 抛异常但没人 catch 时静默丢失，UI 看上去就"什么也没发生"。
     */
    private val coroutineCrashHandler = CoroutineExceptionHandler { _, throwable ->
        try {
            android.util.Log.e("YunqiCrash", "协程未捕获异常", throwable)
            val sw = java.io.StringWriter()
            throwable.printStackTrace(java.io.PrintWriter(sw))
            // 用 apply 不阻塞主线程；commit 同步落盘可能让 UI 线程卡住几十到几百毫秒(中低端机会触发 ANR)
            getApplication<Application>()
                .getSharedPreferences("yunqi_crash", android.content.Context.MODE_PRIVATE)
                .edit()
                .putString("last_crash", throwable::class.java.simpleName + ": " + (throwable.message ?: "") + "\n\n" + sw)
                .apply()
            _state.value = _state.value.copy(toast = "出错：" + (throwable.message ?: throwable::class.java.simpleName))
        } catch (_: Throwable) {
        }
    }
    private val safeScope get() = viewModelScope + coroutineCrashHandler

    data class State(
        val me: Me? = null,
        val settings: Settings = Settings(),
        val history: List<HistoryItem> = emptyList(),
        val favorites: List<FavoriteItem> = emptyList(),
        val hotRanks: HotRanks? = null,
        val hotBroadcasts: HotBroadcasts? = null,
        val update: AppUpdate? = null,
        val loading: Boolean = false,
        val lastError: String? = null,
        val toast: String? = null
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    fun bootstrap() {
        // 把 SP 持久化的 token 注入 ApiClient，使重启后也能保持登录
        val prefs = com.yunqi.video.app.native.data.Prefs.get(getApplication())
        com.yunqi.video.app.native.data.ApiClient.attachPersistence(
            accessLoader = { prefs.sessionToken },
            refreshLoader = { prefs.refreshToken },
            saver = { access, refresh ->
                prefs.sessionToken = access
                prefs.refreshToken = refresh
            }
        )
        // 不管登录与否，立刻把本地历史 / 收藏先填进 state（瞬间有内容显示）
        _state.value = _state.value.copy(
            history = loadLocalHistory(),
            favorites = loadLocalFavorites()
        )
        safeScope.launch {
            _state.value = _state.value.copy(loading = true)
            // 并行拉 settings / me / 首页热榜（首页热榜后端已开放为公开）
            kotlinx.coroutines.coroutineScope {
                val settingsDef = async(kotlinx.coroutines.Dispatchers.IO) { Repository.loadSettings() }
                val meDef = async(kotlinx.coroutines.Dispatchers.IO) { Repository.me() }
                val ranksDef = async(kotlinx.coroutines.Dispatchers.IO) { Repository.hotRanks() }
                val hotDef = async(kotlinx.coroutines.Dispatchers.IO) { Repository.hotBroadcasts() }
                val settings = settingsDef.await().getOrNull() ?: Settings()
                val me = meDef.await().getOrNull()
                _state.value = _state.value.copy(settings = settings, me = me)
                ranksDef.await().onSuccess { _state.value = _state.value.copy(hotRanks = it) }
                hotDef.await().onSuccess { _state.value = _state.value.copy(hotBroadcasts = it) }
            }
            // 已登录才拉个人内容
            if (_state.value.me != null) refreshUserContent()
            _state.value = _state.value.copy(loading = false)
            checkUpdateSilently()
        }
    }

    /** 用户在首页"重试"时调用：把首页热榜再拉一次（不依赖登录）。 */
    fun refreshHome() {
        safeScope.launch {
            _state.value = _state.value.copy(loading = true)
            kotlinx.coroutines.coroutineScope {
                val ranksDef = async(kotlinx.coroutines.Dispatchers.IO) { Repository.hotRanks() }
                val hotDef = async(kotlinx.coroutines.Dispatchers.IO) { Repository.hotBroadcasts() }
                ranksDef.await()
                    .onSuccess { _state.value = _state.value.copy(hotRanks = it) }
                    .onFailure { _state.value = _state.value.copy(toast = it.message ?: "热榜拉取失败") }
                hotDef.await().onSuccess { _state.value = _state.value.copy(hotBroadcasts = it) }
            }
            if (_state.value.me != null) refreshUserContent()
            _state.value = _state.value.copy(loading = false)
        }
    }

    private suspend fun refreshUserContent() = kotlinx.coroutines.coroutineScope {
        // 并行拉热榜和历史
        val historyDeferred = async(kotlinx.coroutines.Dispatchers.IO) { Repository.history() }
        val hotRanksDeferred = async(kotlinx.coroutines.Dispatchers.IO) { Repository.hotRanks() }
        val hotBroadcastsDeferred = async(kotlinx.coroutines.Dispatchers.IO) { Repository.hotBroadcasts() }
        val favoritesDeferred = async(kotlinx.coroutines.Dispatchers.IO) { Repository.listFavorites() }
        hotRanksDeferred.await().onSuccess { ranks -> _state.value = _state.value.copy(hotRanks = ranks) }
        hotBroadcastsDeferred.await().onSuccess { hot -> _state.value = _state.value.copy(hotBroadcasts = hot) }
        favoritesDeferred.await().onSuccess { favs -> _state.value = _state.value.copy(favorites = favs) }
        // 历史最后填，这样填进去时 hotRanks 已经在 state 里，cover 兜底能命中
        historyDeferred.await().onSuccess { history ->
            // 双重去重：sourceUrl 唯一（LazyColumn key 必须唯一），剧名也去重（同剧不同集合并）
            val seenUrls = HashSet<String>()
            val seenSeries = HashSet<String>()
            val out = ArrayList<HistoryItem>(history.size)
            for (raw in history) {
                val cleanedSeries = com.yunqi.video.app.native.util.TitleSanitizer.clean(
                    raw.seriesTitle.ifBlank { raw.title }
                ).trim()
                if (raw.sourceUrl.isNotBlank() && !seenUrls.add(raw.sourceUrl)) continue
                if (cleanedSeries.isNotBlank() && !seenSeries.add(cleanedSeries)) continue
                val cover = raw.cover.ifBlank { lookupCoverByTitle(cleanedSeries) }
                out.add(raw.copy(cover = cover))
            }
            _state.value = _state.value.copy(history = out)
        }
    }

    fun toggleFavorite(item: FavoriteItem, onResult: (Boolean) -> Unit = {}) {
        safeScope.launch {
            val already = _state.value.favorites.any { it.sourceUrl == item.sourceUrl }
            if (already) {
                val newList = _state.value.favorites.filter { it.sourceUrl != item.sourceUrl }
                _state.value = _state.value.copy(favorites = newList, toast = "已取消收藏")
                saveLocalFavorites(newList)
                if (_state.value.me != null) Repository.removeFavorite(item.sourceUrl)
                onResult(false)
            } else {
                val newList = listOf(item) + _state.value.favorites
                _state.value = _state.value.copy(favorites = newList, toast = "已收藏")
                saveLocalFavorites(newList)
                if (_state.value.me != null) Repository.addFavorite(item)
                onResult(true)
            }
        }
    }

    fun clearFavorites() {
        safeScope.launch {
            _state.value = _state.value.copy(favorites = emptyList(), toast = "已清空收藏")
            saveLocalFavorites(emptyList())
            if (_state.value.me != null) Repository.clearFavorites()
        }
    }

    fun isFavorited(sourceUrl: String): Boolean =
        _state.value.favorites.any { it.sourceUrl == sourceUrl }

    /**
     * 找一张同名的封面：用 (清洗后的片名) 跟热榜/热播条目对一对，找到就返回 cover URL。
     * 解决：观看历史里 cover 字段经常为空，但同一部剧在首页热榜里有图。
     */
    fun lookupCoverByTitle(rawTitle: String): String {
        val key = com.yunqi.video.app.native.util.TitleSanitizer.clean(rawTitle).ifBlank { return "" }
        val all = mutableListOf<com.yunqi.video.app.native.data.HotRankItem>()
        _state.value.hotBroadcasts?.items?.let { all.addAll(it) }
        _state.value.hotRanks?.categories?.forEach { all.addAll(it.items) }
        val match = all.firstOrNull { item ->
            val t = com.yunqi.video.app.native.util.TitleSanitizer.clean(item.title)
            t.isNotBlank() && (t == key || t.startsWith(key) || key.startsWith(t))
        }
        return match?.cover.orEmpty()
    }

    fun login(email: String, password: String, onResult: (Boolean) -> Unit) {
        safeScope.launch {
            _state.value = _state.value.copy(loading = true, lastError = null)
            Repository.login(email, password)
                .onSuccess { me ->
                    _state.value = _state.value.copy(loading = false, me = me)
                    refreshUserContent()
                    onResult(true)
                }
                .onFailure { error ->
                    _state.value = _state.value.copy(loading = false, lastError = error.message ?: "登录失败")
                    onResult(false)
                }
        }
    }

    fun register(email: String, password: String, onResult: (String?) -> Unit) {
        safeScope.launch {
            _state.value = _state.value.copy(loading = true, lastError = null)
            Repository.register(email, password)
                .onSuccess { pending ->
                    _state.value = _state.value.copy(loading = false, toast = "验证码已发送到邮箱")
                    onResult(pending.email)
                }
                .onFailure { error ->
                    _state.value = _state.value.copy(loading = false, lastError = error.message ?: "注册失败")
                    onResult(null)
                }
        }
    }

    fun verifyEmail(email: String, code: String, onResult: (Boolean) -> Unit) {
        safeScope.launch {
            _state.value = _state.value.copy(loading = true, lastError = null)
            Repository.verifyEmail(email, code)
                .onSuccess { me ->
                    _state.value = _state.value.copy(loading = false, me = me)
                    refreshUserContent()
                    onResult(true)
                }
                .onFailure { error ->
                    _state.value = _state.value.copy(loading = false, lastError = error.message ?: "邮箱验证失败")
                    onResult(false)
                }
        }
    }

    fun resendEmailVerification(email: String) {
        safeScope.launch {
            _state.value = _state.value.copy(loading = true, lastError = null)
            Repository.requestEmailVerification(email)
                .onSuccess { _state.value = _state.value.copy(loading = false, toast = "新的验证码已发送") }
                .onFailure { error -> _state.value = _state.value.copy(loading = false, lastError = error.message ?: "发送失败") }
        }
    }

    fun logout() {
        safeScope.launch {
            Repository.logout()
            _state.value = State(settings = _state.value.settings)
        }
    }

    fun changePassword(oldPwd: String, newPwd: String, onResult: (Boolean, String) -> Unit) {
        safeScope.launch {
            Repository.changePassword(oldPwd, newPwd)
                .onSuccess { onResult(true, "密码已更新") }
                .onFailure { onResult(false, it.message ?: "修改密码失败") }
        }
    }

    fun clearHistory() {
        // 同时清本地与服务器
        runCatching {
            com.yunqi.video.app.native.data.Prefs.get(getApplication()).localHistoryJson = "[]"
        }
        safeScope.launch {
            if (_state.value.me != null) Repository.clearHistory()
            _state.value = _state.value.copy(history = emptyList(), toast = "播放历史已清空")
        }
    }

    /** 删除历史中的单条记录（按 sourceUrl）。立即本地生效；登录态尝试同步后端。 */
    fun removeHistoryItem(sourceUrl: String) {
        if (sourceUrl.isBlank()) return
        // 本地 SP
        runCatching {
            val prefs = com.yunqi.video.app.native.data.Prefs.get(getApplication())
            val arr = org.json.JSONArray(prefs.localHistoryJson)
            val out = org.json.JSONArray()
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                if (o.optString("sourceUrl") == sourceUrl) continue
                out.put(o)
            }
            prefs.localHistoryJson = out.toString()
        }
        // 内存 state
        _state.value = _state.value.copy(
            history = _state.value.history.filter { it.sourceUrl != sourceUrl },
            toast = "已从历史移除"
        )
        // 云端（登录态）
        safeScope.launch {
            if (_state.value.me != null) Repository.removeHistory(sourceUrl)
        }
    }

    fun savePlayback(item: HistoryItem) {
        // 立即本地写一份（未登录也能用）
        saveLocalHistory(item)
        safeScope.launch {
            // 已登录尝试同步到云端
            if (_state.value.me != null) {
                Repository.savePlayback(item)
            }
            // 历史折叠：同一部剧（按清洗后的 seriesTitle）只保留一条最新的
            val newKey = com.yunqi.video.app.native.util.TitleSanitizer.clean(
                item.seriesTitle.ifBlank { item.title }
            ).ifBlank { item.sourceUrl }
            val newList = (listOf(item) + _state.value.history.filter { existing ->
                val existingKey = com.yunqi.video.app.native.util.TitleSanitizer.clean(
                    existing.seriesTitle.ifBlank { existing.title }
                ).ifBlank { existing.sourceUrl }
                existingKey != newKey
            }).take(com.yunqi.video.app.native.data.Prefs.get(getApplication()).historyLimit)
            _state.value = _state.value.copy(history = newList)
        }
    }

    fun saveProgress(sourceUrl: String, position: Int, duration: Int) {
        // 本地更新 progress（视频实际播放时不断刷新）
        updateLocalProgress(sourceUrl, position, duration)
        safeScope.launch {
            if (_state.value.me != null) Repository.saveProgress(sourceUrl, position, duration)
            // 把内存里的 history 进度也同步刷新
            val updated = _state.value.history.map { h ->
                if (h.sourceUrl == sourceUrl) h.copy(positionSeconds = position, durationSeconds = duration) else h
            }
            _state.value = _state.value.copy(history = updated)
        }
    }

    /** 把单条历史合并写到本地 SP（同一部剧不同集只保留最新一条）。 */
    private fun saveLocalHistory(item: HistoryItem) {
        runCatching {
            val prefs = com.yunqi.video.app.native.data.Prefs.get(getApplication())
            val arr = org.json.JSONArray(prefs.localHistoryJson)

            // 折叠 key：清洗后的剧名 + sourceUrl 双指纹。
            // 同剧（剧名相同）或同链接（sourceUrl 相同）都视为同一条记录，会被新写入覆盖。
            // 这能避免脏数据（如 "仙逆_140" 这种被改坏的 title）和正常数据共存导致 LazyColumn key 冲突崩溃。
            fun seriesKeyOf(seriesTitle: String, title: String): String {
                val cleaned = com.yunqi.video.app.native.util.TitleSanitizer.clean(
                    seriesTitle.ifBlank { title }
                )
                return cleaned.trim()
            }

            val map = LinkedHashMap<String, org.json.JSONObject>()
            val now = if (item.time > 0) item.time else System.currentTimeMillis()
            val newObj = org.json.JSONObject().apply {
                put("id", item.id)
                put("title", item.title)
                put("seriesTitle", item.seriesTitle)
                put("episode", item.episode)
                put("sourceUrl", item.sourceUrl)
                put("platform", item.platform)
                put("cover", item.cover)
                put("playCount", item.playCount.coerceAtLeast(1))
                put("time", now)
                put("positionSeconds", item.positionSeconds)
                put("durationSeconds", item.durationSeconds)
                put("apiUrl", item.apiUrl)
                put("apiName", item.apiName)
            }
            val newSeriesKey = seriesKeyOf(item.seriesTitle, item.title)
            // 新条目占两个槽：剧名 key + sourceUrl key,后续遇到任一相等都被覆盖
            if (newSeriesKey.isNotBlank()) map["S:$newSeriesKey"] = newObj
            if (item.sourceUrl.isNotBlank()) map["U:${item.sourceUrl}"] = newObj

            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val seriesKey = seriesKeyOf(o.optString("seriesTitle"), o.optString("title"))
                val urlKey = o.optString("sourceUrl")
                // 任一指纹已经被新条目占了 → 跳过这条旧的（被覆盖）
                if (seriesKey.isNotBlank() && map.containsKey("S:$seriesKey")) {
                    val occupied = map["S:$seriesKey"]
                    if (occupied !== o) continue
                }
                if (urlKey.isNotBlank() && map.containsKey("U:$urlKey")) {
                    val occupied = map["U:$urlKey"]
                    if (occupied !== o) continue
                }
                if (seriesKey.isNotBlank() && !map.containsKey("S:$seriesKey")) map["S:$seriesKey"] = o
                if (urlKey.isNotBlank() && !map.containsKey("U:$urlKey")) map["U:$urlKey"] = o
            }
            // map 里同一 JSONObject 引用会被两个 key 各占一次，去重后再输出
            val out = org.json.JSONArray()
            val written = HashSet<org.json.JSONObject>()
            map.values.forEach { o ->
                if (written.add(o)) out.put(o)
            }
            // 截断到最大数量
            val limit = prefs.historyLimit
            val finalArr = if (out.length() <= limit) out else org.json.JSONArray().also { trimmed ->
                for (i in 0 until limit) trimmed.put(out.get(i))
            }
            prefs.localHistoryJson = finalArr.toString()
        }
    }

    private fun updateLocalProgress(sourceUrl: String, position: Int, duration: Int) {
        runCatching {
            val prefs = com.yunqi.video.app.native.data.Prefs.get(getApplication())
            val arr = org.json.JSONArray(prefs.localHistoryJson)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                if (o.optString("sourceUrl") == sourceUrl) {
                    o.put("positionSeconds", position)
                    o.put("durationSeconds", duration)
                    o.put("time", System.currentTimeMillis())
                }
            }
            prefs.localHistoryJson = arr.toString()
        }
    }

    private fun loadLocalHistory(): List<HistoryItem> = runCatching {
        val prefs = com.yunqi.video.app.native.data.Prefs.get(getApplication())
        val arr = org.json.JSONArray(prefs.localHistoryJson)
        // 双重去重：剧名重复 跳过；sourceUrl 重复也跳过。
        // 这能保证返回列表的 sourceUrl 唯一，LazyColumn 用 sourceUrl 当 key 不会再崩溃。
        val seenSeries = HashSet<String>()
        val seenUrls = HashSet<String>()
        val out = ArrayList<HistoryItem>(arr.length())
        for (i in 0 until arr.length()) {
            val item = HistoryItem.parse(arr.getJSONObject(i))
            val cleanedSeries = com.yunqi.video.app.native.util.TitleSanitizer.clean(
                item.seriesTitle.ifBlank { item.title }
            ).trim()
            // sourceUrl 是 LazyColumn 的 key，必须唯一
            if (item.sourceUrl.isNotBlank() && !seenUrls.add(item.sourceUrl)) continue
            // 剧名也去重
            if (cleanedSeries.isNotBlank() && !seenSeries.add(cleanedSeries)) continue
            out.add(item)
        }
        out
    }.getOrDefault(emptyList())

    private fun loadLocalFavorites(): List<FavoriteItem> = runCatching {
        val prefs = com.yunqi.video.app.native.data.Prefs.get(getApplication())
        val arr = org.json.JSONArray(prefs.localFavoritesJson)
        val out = ArrayList<FavoriteItem>(arr.length())
        for (i in 0 until arr.length()) {
            out.add(FavoriteItem.parse(arr.getJSONObject(i)))
        }
        out
    }.getOrDefault(emptyList())

    private fun saveLocalFavorites(list: List<FavoriteItem>) {
        runCatching {
            val arr = org.json.JSONArray()
            for (f in list) {
                arr.put(org.json.JSONObject().apply {
                    put("id", f.id)
                    put("sourceUrl", f.sourceUrl)
                    put("title", f.title)
                    put("seriesTitle", f.seriesTitle)
                    put("episode", f.episode)
                    put("cover", f.cover)
                    put("platform", f.platform)
                    put("platformLabel", f.platformLabel)
                    put("note", f.note)
                    put("createdAt", f.createdAt)
                })
            }
            com.yunqi.video.app.native.data.Prefs.get(getApplication()).localFavoritesJson = arr.toString()
        }
    }

    fun parsers(): List<ParserApi> = _state.value.settings.parserApis

    suspend fun sniff(activity: android.app.Activity, target: String): String =
        sniffer.sniff(activity, target, parsers())

    suspend fun sniffCandidate(
        activity: android.app.Activity,
        target: String,
        parsers: List<ParserApi> = parsers(),
        timeoutMs: Long = 30_000L,
    ): MediaCandidate = sniffer.sniffCandidate(activity, target, parsers, timeoutMs)

    suspend fun videoMeta(url: String): Result<VideoMeta> = Repository.videoMeta(url)

    suspend fun episodes(platform: String, title: String): Result<EpisodesResult> =
        Repository.episodes(platform, title)

    suspend fun findVideoUrl(platform: String, title: String, episode: String): Result<FindResult> =
        Repository.findVideoUrl(platform, title, episode)

    suspend fun searchKeyword(keyword: String, platform: String = ""): Result<FindResult> =
        Repository.findVideo(keyword, platform)

    fun consumeToast() {
        if (_state.value.toast != null) _state.value = _state.value.copy(toast = null)
    }

    /** 主动推一条 toast（snackbar）。 */
    fun pushToast(message: String) {
        if (message.isNotBlank()) _state.value = _state.value.copy(toast = message)
    }

    /** 用户从微信/浏览器把视频分享/打开到 app 时，记录 sourceUrl，AppNavigation 用 LaunchedEffect 处理一次。 */
    private val _pendingShare = MutableStateFlow<com.yunqi.video.app.native.ShareIntents.IncomingTarget?>(null)
    val pendingShare: StateFlow<com.yunqi.video.app.native.ShareIntents.IncomingTarget?> = _pendingShare.asStateFlow()
    fun pushShare(target: com.yunqi.video.app.native.ShareIntents.IncomingTarget) {
        _pendingShare.value = target
    }
    fun consumeShare() {
        if (_pendingShare.value != null) _pendingShare.value = null
    }

    fun reportActivity(action: String, payload: JSONObject = JSONObject()) {
        safeScope.launch { Repository.logActivity(action, payload) }
    }

    /** 用户主动报告问题。带 app 版本 / 设备型号 / 当前路由。结果通过 toast 反馈。 */
    fun reportFeedback(message: String, onDone: (Boolean) -> Unit = {}) {
        if (message.isBlank()) {
            onDone(false)
            return
        }
        val ctx = getApplication<Application>()
        val ua = ("YunqiVideo/${com.yunqi.video.app.BuildConfig.VERSION_NAME}"
            + " (build ${com.yunqi.video.app.BuildConfig.VERSION_CODE}) "
            + "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL} "
            + "Android ${android.os.Build.VERSION.RELEASE}/SDK${android.os.Build.VERSION.SDK_INT}")
        val tail = collectRecentLogcatTail(ctx, lines = 80)
        val combined = buildString {
            append(message.trim().take(2000))
            if (tail.isNotBlank()) {
                append("\n\n--- 最近日志 ---\n")
                append(tail.take(4000))
            }
        }
        safeScope.launch {
            val ok = Repository.reportFeedback(
                message = combined,
                url = "android://feedback",
                userAgent = ua
            ).isSuccess
            _state.value = _state.value.copy(toast = if (ok) "已发送，谢谢反馈" else "发送失败，请稍后重试")
            onDone(ok)
        }
    }

    private fun collectRecentLogcatTail(ctx: android.content.Context, lines: Int): String {
        return runCatching {
            val process = Runtime.getRuntime().exec(arrayOf("logcat", "-d", "-t", lines.toString(), "-v", "time"))
            process.inputStream.bufferedReader().use { it.readText() }
        }.getOrDefault("")
    }

    fun checkUpdate(onResult: (AppUpdate?) -> Unit) {
        safeScope.launch {
            Repository.appUpdate(BuildConfig.VERSION_CODE, BuildConfig.VERSION_NAME)
                .onSuccess {
                    _state.value = _state.value.copy(update = it)
                    onResult(it)
                }
                .onFailure {
                    _state.value = _state.value.copy(toast = it.message ?: "检查更新失败")
                    onResult(null)
                }
        }
    }

    private fun checkUpdateSilently() {
        safeScope.launch {
            // 启动后等 4 秒，让首页内容先渲染出来再做更新提示，不然刚开 app 就被弹窗打断很突兀
            kotlinx.coroutines.delay(4_000L)
            Repository.appUpdate(BuildConfig.VERSION_CODE, BuildConfig.VERSION_NAME)
                .onSuccess { if (it.hasUpdate) _state.value = _state.value.copy(update = it) }
        }
    }
}
