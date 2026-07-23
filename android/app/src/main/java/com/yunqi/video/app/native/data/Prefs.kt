package com.yunqi.video.app.native.data

import android.content.Context
import android.content.SharedPreferences

/**
 * 用户偏好（本地）。SharedPreferences 单例，读写都是 KV 字符串。
 */
class Prefs private constructor(private val sp: SharedPreferences) {

    var autoPlay: Boolean
        get() = sp.getBoolean(KEY_AUTOPLAY, true)
        set(v) = sp.edit().putBoolean(KEY_AUTOPLAY, v).apply()

    /** 视频画质偏好：auto / hd / fhd */
    var preferredQuality: String
        get() = sp.getString(KEY_QUALITY, "auto") ?: "auto"
        set(v) = sp.edit().putString(KEY_QUALITY, v).apply()

    /** 默认平台：tencent / bilibili / iqiyi / youku / mgtv / "" 全部 */
    var preferredPlatform: String
        get() = sp.getString(KEY_PLATFORM, "") ?: ""
        set(v) = sp.edit().putString(KEY_PLATFORM, v).apply()

    /** 主题：system / light / dark */
    var themeMode: String
        get() = sp.getString(KEY_THEME, "dark") ?: "dark"
        set(v) = sp.edit().putString(KEY_THEME, v).apply()

    /** 是否使用 Android 12+ 动态色 */
    var dynamicColor: Boolean
        get() = sp.getBoolean(KEY_DYNAMIC, false)
        set(v) = sp.edit().putBoolean(KEY_DYNAMIC, v).apply()

    /** 是否允许专门播放页进入画中画（PiP）。默认关闭，用户可主动开启。 */
    var pipEnabled: Boolean
        get() = sp.getBoolean(KEY_PIP, false)
        set(v) = sp.edit().putBoolean(KEY_PIP, v).apply()

    /** 锁定横屏 / 竖屏 / 自动旋转：lock_landscape / lock_portrait / auto */
    var orientationLock: String
        get() = sp.getString(KEY_ORIENT, "auto") ?: "auto"
        set(v) = sp.edit().putString(KEY_ORIENT, v).apply()

    /** 当前 session token，用于持久化。 */
    var sessionToken: String
        get() = sp.getString(KEY_SESSION, "") ?: ""
        set(v) = sp.edit().putString(KEY_SESSION, v).apply()

    var refreshToken: String
        get() = sp.getString(KEY_REFRESH, "") ?: ""
        set(v) = sp.edit().putString(KEY_REFRESH, v).apply()

    var acceptedTermsVersion: Int
        get() = sp.getInt(KEY_TERMS_VERSION, 0)
        set(v) = sp.edit().putInt(KEY_TERMS_VERSION, v).apply()

    /** 本地观看历史 JSON（未登录时用本地，登录态会和云端 merge）。 */
    var localHistoryJson: String
        get() = sp.getString(KEY_LOCAL_HISTORY, "[]") ?: "[]"
        set(v) = sp.edit().putString(KEY_LOCAL_HISTORY, v).apply()

    /** 本地收藏 JSON（未登录时用本地）。 */
    var localFavoritesJson: String
        get() = sp.getString(KEY_LOCAL_FAVORITES, "[]") ?: "[]"
        set(v) = sp.edit().putString(KEY_LOCAL_FAVORITES, v).apply()

    // ─── 新增：v1.0.52+ 个性化设置 ─────────────────────────

    /** 跳片头：每集开始自动跳过的秒数。0 = 不跳。范围 0..120。 */
    var skipIntroSeconds: Int
        get() = sp.getInt(KEY_SKIP_INTRO, 0).coerceIn(0, 120)
        set(v) = sp.edit().putInt(KEY_SKIP_INTRO, v.coerceIn(0, 120)).apply()

    /** 倍速记忆。1.0 = 默认。范围 0.5x..3.0x。 */
    var preferredPlaybackRate: Float
        get() = sp.getFloat(KEY_RATE, 1.0f).coerceIn(0.5f, 3.0f)
        set(v) = sp.edit().putFloat(KEY_RATE, v.coerceIn(0.5f, 3.0f)).apply()

    /** 投屏：上次成功投屏的设备 id（用于下次扫描时优先选中）。 */
    var lastCastDeviceId: String
        get() = sp.getString(KEY_CAST_LAST_DEVICE, "") ?: ""
        set(v) = sp.edit().putString(KEY_CAST_LAST_DEVICE, v).apply()

    /** 投屏：上次成功投屏的设备友好名（仅展示用）。 */
    var lastCastDeviceName: String
        get() = sp.getString(KEY_CAST_LAST_NAME, "") ?: ""
        set(v) = sp.edit().putString(KEY_CAST_LAST_NAME, v).apply()

    /** 默认排序：hot / time / episode */
    var defaultSort: String
        get() = sp.getString(KEY_SORT, "hot") ?: "hot"
        set(v) = sp.edit().putString(KEY_SORT, v).apply()

    /** 历史记录上限。默认 50，可选 50/100/200。 */
    var historyLimit: Int
        get() = sp.getInt(KEY_HISTORY_LIMIT, 50).let {
            when (it) { 50, 100, 200 -> it; else -> 50 }
        }
        set(v) = sp.edit().putInt(KEY_HISTORY_LIMIT, when (v) { 50, 100, 200 -> v; else -> 50 }).apply()

    /** 字体大小：small / medium / large。Compose 用乘数 0.9 / 1.0 / 1.15 渲染。 */
    var fontScale: String
        get() = sp.getString(KEY_FONT_SCALE, "medium") ?: "medium"
        set(v) = sp.edit().putString(KEY_FONT_SCALE, v).apply()

    /** 启动页：home / find / last */
    var startupTab: String
        get() = sp.getString(KEY_STARTUP, "home") ?: "home"
        set(v) = sp.edit().putString(KEY_STARTUP, v).apply()

    /** 上次打开时停留的 tab，给"上次离开"启动模式用。 */
    var lastTab: String
        get() = sp.getString(KEY_LAST_TAB, "home") ?: "home"
        set(v) = sp.edit().putString(KEY_LAST_TAB, v).apply()

    /** 底部 tab 栏始终显示（false = 滚动时隐藏）。 */
    var tabBarAlwaysVisible: Boolean
        get() = sp.getBoolean(KEY_TABBAR_ALWAYS, true)
        set(v) = sp.edit().putBoolean(KEY_TABBAR_ALWAYS, v).apply()

    /**
     * 搜索历史：最近搜索词，最多 10 条，用 \n 分隔。
     * 新词放最前；不区分大小写去重。
     */
    var searchHistory: List<String>
        get() {
            val raw = sp.getString(KEY_SEARCH_HISTORY, "") ?: ""
            if (raw.isBlank()) return emptyList()
            return raw.split('\n').filter { it.isNotBlank() }
        }
        set(value) {
            val joined = value.take(10).joinToString("\n")
            sp.edit().putString(KEY_SEARCH_HISTORY, joined).apply()
        }

    /** 加一条搜索词到历史；自动去重 + 截断到 10 条。 */
    fun pushSearchHistory(term: String) {
        val t = term.trim()
        if (t.isEmpty()) return
        val cur = searchHistory.toMutableList()
        cur.removeAll { it.equals(t, ignoreCase = true) }
        cur.add(0, t)
        searchHistory = cur.take(10)
    }

    fun clearSearchHistory() { searchHistory = emptyList() }

    /** 双击全屏开关。默认开。 */
    var doubleTapFullscreen: Boolean
        get() = sp.getBoolean(KEY_DBL_TAP_FS, true)
        set(v) = sp.edit().putBoolean(KEY_DBL_TAP_FS, v).apply()

    /** 后台播放（小窗 / 静默继续）开关。默认关——需要主动打开。 */
    var backgroundPlay: Boolean
        get() = sp.getBoolean(KEY_BG_PLAY, false)
        set(v) = sp.edit().putBoolean(KEY_BG_PLAY, v).apply()

    /** 用户「不再提醒此版本」标记的 versionCode（启动自动提示要跳过它）。 */
    var skippedUpdateCode: Int
        get() = sp.getInt(KEY_SKIPPED_CODE, 0)
        set(v) = sp.edit().putInt(KEY_SKIPPED_CODE, v).apply()

    /** 启动自动提示：上次提示的时间戳（24h 内同一版本不再二次提示）。 */
    var lastUpdatePromptAt: Long
        get() = sp.getLong(KEY_LAST_PROMPT, 0L)
        set(v) = sp.edit().putLong(KEY_LAST_PROMPT, v).apply()

    companion object {
        private const val NAME = "yunqi_native_prefs"
        private const val KEY_AUTOPLAY = "auto_play"
        private const val KEY_QUALITY = "preferred_quality"
        private const val KEY_PLATFORM = "preferred_platform"
        private const val KEY_THEME = "theme_mode"
        private const val KEY_DYNAMIC = "dynamic_color"
        private const val KEY_TERMS_VERSION = "accepted_terms_version"
        private const val KEY_SESSION = "session_token"
        private const val KEY_REFRESH = "refresh_token"
        private const val KEY_PIP = "pip_enabled"
        private const val KEY_ORIENT = "orientation_lock"
        private const val KEY_LOCAL_HISTORY = "local_history"
        private const val KEY_LOCAL_FAVORITES = "local_favorites"

        // v1.0.52+
        private const val KEY_SKIP_INTRO = "skip_intro_seconds"
        private const val KEY_RATE = "preferred_playback_rate"
        private const val KEY_CAST_LAST_DEVICE = "cast_last_device_id"
        private const val KEY_CAST_LAST_NAME = "cast_last_device_name"
        private const val KEY_SORT = "default_sort"
        private const val KEY_HISTORY_LIMIT = "history_limit"
        private const val KEY_FONT_SCALE = "font_scale"
        private const val KEY_STARTUP = "startup_tab"
        private const val KEY_LAST_TAB = "last_tab"
        private const val KEY_TABBAR_ALWAYS = "tabbar_always_visible"

        // v1.0.54+
        private const val KEY_SEARCH_HISTORY = "search_history"
        private const val KEY_DBL_TAP_FS = "double_tap_fullscreen"
        private const val KEY_BG_PLAY = "background_play"
        private const val KEY_SKIPPED_CODE = "skipped_update_code"
        private const val KEY_LAST_PROMPT = "last_update_prompt_at"

        @Volatile private var INSTANCE: Prefs? = null
        fun get(context: Context): Prefs = INSTANCE ?: synchronized(this) {
            INSTANCE ?: Prefs(context.applicationContext.getSharedPreferences(NAME, Context.MODE_PRIVATE)).also { INSTANCE = it }
        }
    }
}
