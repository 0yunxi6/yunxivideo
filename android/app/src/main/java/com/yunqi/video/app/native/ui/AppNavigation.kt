package com.yunqi.video.app.native.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SystemUpdateAlt
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.yunqi.video.app.native.ui.detail.DetailScreen
import com.yunqi.video.app.native.ui.history.HistoryScreen
import com.yunqi.video.app.native.ui.home.HomeScreen
import com.yunqi.video.app.native.ui.login.LoginScreen
import com.yunqi.video.app.native.ui.player.NativePlaybackScreen
import com.yunqi.video.app.native.ui.profile.ProfileScreen
import com.yunqi.video.app.native.ui.search.SearchScreen
import com.yunqi.video.app.native.ui.settings.SettingsScreen
import java.net.URLDecoder
import java.net.URLEncoder

/**
 * 路由定义。带视频信息的路由用 query 参数（?url=&title=&platform=），不要把 URL
 * 塞进 path 占位符，否则 sourceUrl 内的斜杠会在解码时把路径切断。
 */
private object Routes {
    const val HOME = "home"
    const val SEARCH = "search"
    const val HISTORY = "history"
    const val PROFILE = "profile"
    const val SETTINGS = "settings"
    const val FAVORITES = "favorites"
    const val DOWNLOADS = "downloads"
    const val FOLLOWS = "follows"
    const val LOGIN = "login"

    const val DETAIL = "detail?url={url}&title={title}&platform={platform}&episode={episode}"
    const val PLAYER = "player?url={url}&title={title}&platform={platform}&series={series}"

    fun detail(url: String, title: String, platform: String, episode: String = "") =
        "detail?url=${enc(url)}&title=${enc(title)}&platform=${enc(platform)}&episode=${enc(episode)}"

    fun player(url: String, title: String, platform: String, series: String = "") =
        "player?url=${enc(url)}&title=${enc(title)}&platform=${enc(platform)}&series=${enc(series)}"

    private fun enc(v: String): String =
        if (v.isBlank()) "" else URLEncoder.encode(v, "UTF-8")
}

private val tabs = listOf(
    Triple(Routes.HOME, "首页", Icons.Outlined.Home),
    Triple(Routes.SEARCH, "搜索", Icons.Outlined.Search),
    Triple(Routes.HISTORY, "历史", Icons.Outlined.History),
    Triple(Routes.PROFILE, "我的", Icons.Outlined.Person)
)

@Composable
fun AppNavigation(viewModel: AppViewModel) {
    val nav = rememberNavController()
    val state by viewModel.state.collectAsStateWithLifecycle()
    val snackbarHost = remember { SnackbarHostState() }

    val pendingShare by viewModel.pendingShare.collectAsStateWithLifecycle()
    LaunchedEffect(pendingShare) {
        val target = pendingShare ?: return@LaunchedEffect
        if (target.sourceUrl.isNotBlank()) {
            // 直接进详情；DetailScreen 拿到 URL 后会去拉 meta + 剧集
            nav.navigate(Routes.detail(target.sourceUrl, target.title, ""))
        }
        viewModel.consumeShare()
    }

    // 启动页：根据 prefs.startupTab 决定首次展示哪个 tab。
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val prefs = androidx.compose.runtime.remember { com.yunqi.video.app.native.data.Prefs.get(ctx) }
    androidx.compose.runtime.LaunchedEffect(Unit) {
        val target = when (prefs.startupTab) {
            "find" -> Routes.SEARCH
            "last" -> when (prefs.lastTab) {
                Routes.SEARCH, Routes.HISTORY, Routes.PROFILE -> prefs.lastTab
                else -> Routes.HOME
            }
            else -> Routes.HOME
        }
        if (target != Routes.HOME) switchTab(nav, target)
    }

    // 离开 app 时记录"上次离开的 tab"，下次"启动页=上次离开"用。
    val backStack by nav.currentBackStackEntryAsState()
    androidx.compose.runtime.LaunchedEffect(backStack?.destination?.route) {
        val r = backStack?.destination?.route ?: return@LaunchedEffect
        if (r == Routes.HOME || r == Routes.SEARCH || r == Routes.HISTORY || r == Routes.PROFILE) {
            prefs.lastTab = r
        }
    }

    LaunchedEffect(state.toast) {
        val t = state.toast
        if (t != null) {
            snackbarHost.showSnackbar(t)
            viewModel.consumeToast()
        }
    }

    // 启动自动提示更新：state.update 是 checkUpdateSilently 写入的。
    //   - hasUpdate=true 才提示
    //   - 用户「不再提醒此版本」会写 prefs.skippedUpdateCode，跳过同 versionCode
    //   - 同一版本 24h 内不再二次弹（用户点了「稍后」也好，意外退出也好）
    var pendingUpdate by androidx.compose.runtime.remember {
        androidx.compose.runtime.mutableStateOf<com.yunqi.video.app.native.data.AppUpdate?>(null)
    }
    LaunchedEffect(state.update) {
        val u = state.update ?: return@LaunchedEffect
        if (!u.hasUpdate) return@LaunchedEffect
        if (u.latestVersionCode > 0 && u.latestVersionCode == prefs.skippedUpdateCode) return@LaunchedEffect
        val now = System.currentTimeMillis()
        // 强制更新跳过节流，必须显示
        if (!u.forceUpdate && now - prefs.lastUpdatePromptAt < 24L * 3600_000L) return@LaunchedEffect
        prefs.lastUpdatePromptAt = now
        pendingUpdate = u
    }

    Scaffold(
        bottomBar = { AppBottomBar(nav) },
        snackbarHost = { SnackbarHost(snackbarHost) },
        containerColor = MaterialTheme.colorScheme.background
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding).background(MaterialTheme.colorScheme.background)) {
            NavHost(navController = nav, startDestination = Routes.HOME) {
                composable(Routes.HOME) {
                    SafeBoundary("首页") {
                        HomeScreen(
                            viewModel = viewModel,
                            onSearch = { switchTab(nav, Routes.SEARCH) },
                            onPlayHistory = { item ->
                                if (item.sourceUrl.isNotBlank()) {
                                    val cleanedSeries = com.yunqi.video.app.native.util.TitleSanitizer.clean(
                                        item.seriesTitle.ifBlank { item.title }
                                    ).ifBlank { item.seriesTitle.ifBlank { item.title } }
                                    nav.navigate(
                                        Routes.detail(
                                            item.sourceUrl,
                                            cleanedSeries,
                                            item.platform,
                                            item.episode
                                        )
                                    )
                                }
                            },
                            onOpenHot = { item ->
                                if (item.url.isNotBlank()) {
                                    nav.navigate(Routes.detail(item.url, item.title, item.platform))
                                } else {
                                    switchTab(nav, Routes.SEARCH)
                                }
                            }
                        )
                    }
                }
                composable(Routes.SEARCH) {
                    SafeBoundary("搜索") {
                        SearchScreen(
                            viewModel = viewModel,
                            onBack = {
                                // 搜索页的"返回"按钮：优先退回上一级（如果有栈），
                                // 没有栈才回首页（用户从底部 tab 直接进的搜索）
                                if (!nav.popBackStack()) switchTab(nav, Routes.HOME)
                            },
                            onSubmitDirect = { target, title, platform ->
                                if (target.isNotBlank()) {
                                    nav.navigate(Routes.detail(target, title, platform))
                                }
                            },
                            onPickCandidate = { c, platform ->
                                if (c.url.isNotBlank()) {
                                    nav.navigate(Routes.detail(c.url, c.title, platform))
                                }
                            }
                        )
                    }
                }
                composable(Routes.HISTORY) {
                    SafeBoundary("历史") {
                        HistoryScreen(
                            viewModel = viewModel,
                            onPlay = { item ->
                                if (item.sourceUrl.isNotBlank()) {
                                    // 点历史进详情页：海报 + 选集 + 内联播放器，由用户自己点全屏
                                    val cleanedSeries = com.yunqi.video.app.native.util.TitleSanitizer.clean(
                                        item.seriesTitle.ifBlank { item.title }
                                    ).ifBlank { item.seriesTitle.ifBlank { item.title } }
                                    nav.navigate(
                                        Routes.detail(
                                            item.sourceUrl,
                                            cleanedSeries,
                                            item.platform,
                                            item.episode
                                        )
                                    )
                                }
                            }
                        )
                    }
                }
                composable(Routes.PROFILE) {
                    SafeBoundary("我的") {
                        ProfileScreen(
                            viewModel = viewModel,
                            onLogin = { nav.navigate(Routes.LOGIN) },
                            onOpenHistory = { switchTab(nav, Routes.HISTORY) },
                            onOpenFavorites = { nav.navigate(Routes.FAVORITES) },
                            onOpenDownloads = { nav.navigate(Routes.DOWNLOADS) },
                            onOpenSettings = { nav.navigate(Routes.SETTINGS) },
                            onOpenFollows = { nav.navigate(Routes.FOLLOWS) },
                            onContinueWatch = { item ->
                                if (item.sourceUrl.isNotBlank()) {
                                    val cleanedSeries = com.yunqi.video.app.native.util.TitleSanitizer.clean(
                                        item.seriesTitle.ifBlank { item.title }
                                    ).ifBlank { item.seriesTitle.ifBlank { item.title } }
                                    nav.navigate(
                                        Routes.detail(
                                            item.sourceUrl,
                                            cleanedSeries,
                                            item.platform,
                                            item.episode
                                        )
                                    )
                                }
                            }
                        )
                    }
                }
                composable(Routes.FAVORITES) {
                    SafeBoundary("我的收藏") {
                        com.yunqi.video.app.native.ui.favorites.FavoritesScreen(
                            viewModel = viewModel,
                            onBack = { nav.popBackStack() },
                            onPlay = { fav ->
                                if (fav.sourceUrl.isNotBlank()) {
                                    val cleanedSeries = com.yunqi.video.app.native.util.TitleSanitizer.clean(
                                        fav.seriesTitle.ifBlank { fav.title }
                                    ).ifBlank { fav.seriesTitle.ifBlank { fav.title } }
                                    nav.navigate(
                                        Routes.detail(
                                            fav.sourceUrl,
                                            cleanedSeries,
                                            fav.platform
                                        )
                                    )
                                }
                            }
                        )
                    }
                }
                composable(Routes.SETTINGS) {
                    SafeBoundary("设置") {
                        SettingsScreen(
                            viewModel = viewModel,
                            onBack = { nav.popBackStack() },
                            onLogout = {
                                viewModel.logout()
                                nav.popBackStack()
                            }
                        )
                    }
                }
                composable(Routes.DOWNLOADS) {
                    SafeBoundary("我的下载") {
                        com.yunqi.video.app.native.ui.downloads.DownloadsScreen(
                            viewModel = viewModel,
                            onBack = { nav.popBackStack() }
                        )
                    }
                }
                composable(Routes.FOLLOWS) {
                    SafeBoundary("我的追更") {
                        com.yunqi.video.app.native.ui.follow.FollowScreen(
                            onBack = { nav.popBackStack() },
                            onOpen = { item ->
                                if (item.sourceUrl.isNotBlank()) {
                                    nav.navigate(
                                        Routes.detail(
                                            item.sourceUrl,
                                            item.seriesTitle.ifBlank { item.title },
                                            item.platform
                                        )
                                    )
                                }
                            }
                        )
                    }
                }
                composable(Routes.LOGIN) {
                    LoginScreen(
                        viewModel = viewModel,
                        onBack = { nav.popBackStack() },
                        onSuccess = { nav.popBackStack() }
                    )
                }
                composable(
                    route = Routes.DETAIL,
                    arguments = listOf(
                        navArgument("url") { type = NavType.StringType; defaultValue = "" },
                        navArgument("title") { type = NavType.StringType; defaultValue = "" },
                        navArgument("platform") { type = NavType.StringType; defaultValue = "" },
                        navArgument("episode") { type = NavType.StringType; defaultValue = "" }
                    )
                ) { entry ->
                    DetailScreen(
                        sourceUrl = decode(entry.arguments?.getString("url")),
                        initialTitle = decode(entry.arguments?.getString("title")),
                        platform = decode(entry.arguments?.getString("platform")),
                        initialEpisodeLabel = decode(entry.arguments?.getString("episode")),
                        viewModel = viewModel,
                        onBack = { nav.popBackStack() },
                    )
                }
                composable(
                    route = Routes.PLAYER,
                    arguments = listOf(
                        navArgument("url") { type = NavType.StringType; defaultValue = "" },
                        navArgument("title") { type = NavType.StringType; defaultValue = "" },
                        navArgument("platform") { type = NavType.StringType; defaultValue = "" },
                        navArgument("series") { type = NavType.StringType; defaultValue = "" }
                    )
                ) { entry ->
                    val url = decode(entry.arguments?.getString("url"))
                    if (url.isBlank()) {
                        LaunchedEffect(Unit) { nav.popBackStack() }
                    } else {
                        val titleArg = decode(entry.arguments?.getString("title"))
                        val platformArg = decode(entry.arguments?.getString("platform"))
                        val seriesArg = decode(entry.arguments?.getString("series"))
                        NativePlaybackScreen(
                            sourceUrl = url,
                            title = titleArg,
                            platform = platformArg,
                            seriesTitle = seriesArg.ifBlank { titleArg },
                            viewModel = viewModel,
                            onBack = { nav.popBackStack() },
                            onPickEpisode = { episode ->
                                if (episode.url.isNotBlank()) {
                                    val ttl = if (episode.episode.isNotBlank()) "${seriesArg.ifBlank { titleArg }} · ${episode.episode}" else seriesArg.ifBlank { titleArg }
                                    nav.navigate(Routes.player(episode.url, ttl, platformArg, seriesArg.ifBlank { titleArg })) {
                                        popUpTo(Routes.PLAYER) { inclusive = true }
                                    }
                                }
                            }
                        )
                    }
                }
            }
        }
    }

    // 启动自动更新弹窗：高级感卡片，显示文案 + 实时进度条 + 提前授权
    pendingUpdate?.let { upd ->
        AutoUpdateSheet(
            update = upd,
            onDismiss = { pendingUpdate = null },
            onSkipThisVersion = {
                prefs.skippedUpdateCode = upd.latestVersionCode
                pendingUpdate = null
            },
            onDownload = {
                val url = upd.downloadUrl.ifBlank { defaultDownloadUrl() }
                com.yunqi.video.app.native.AppUpdater.startDownload(ctx, url)
                // 注意：不立刻关闭，保留弹窗给进度条
            }
        )
    }
}

/** 兜底下载 URL：从 ApiClient 里读 baseUrl，万一接口没返回 downloadUrl 时用。 */
private fun defaultDownloadUrl(): String {
    val base = runCatching { com.yunqi.video.app.native.data.ApiClient.baseUrl() }.getOrDefault("")
    val trimmed = base.trimEnd('/')
    return if (trimmed.isBlank()) "http://115.159.212.190/downloads/yunqi-video-v1.1.9-release.apk"
    else "$trimmed/downloads/yunqi-video-v1.1.9-release.apk"
}

/**
 * 启动自动更新提示 —— 用 ModalBottomSheet 风格的居中卡片，比原 AlertDialog 更显眼，
 * 且可以容纳「下载进度条」「实时下载状态」「跳过/稍后」等多个区块。
 */
@androidx.compose.runtime.Composable
private fun AutoUpdateSheet(
    update: com.yunqi.video.app.native.data.AppUpdate,
    onDismiss: () -> Unit,
    onSkipThisVersion: () -> Unit,
    onDownload: () -> Unit
) {
    val isForce = update.forceUpdate
    val progress by com.yunqi.video.app.native.AppUpdater.progressFlow.collectAsStateWithLifecycle()
    val isDownloading = progress.active
    val isFinished = progress.percent == 100 && !progress.active && progress.status.contains("完成")

    androidx.compose.ui.window.Dialog(
        onDismissRequest = { if (!isForce && !isDownloading) onDismiss() },
        properties = androidx.compose.ui.window.DialogProperties(
            dismissOnBackPress = !isForce && !isDownloading,
            dismissOnClickOutside = !isForce && !isDownloading,
            usePlatformDefaultWidth = false
        )
    ) {
        androidx.compose.foundation.layout.Box(
            modifier = androidx.compose.ui.Modifier
                .fillMaxSize()
                .background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.45f)),
            contentAlignment = androidx.compose.ui.Alignment.Center
        ) {
            androidx.compose.material3.Surface(
                modifier = androidx.compose.ui.Modifier
                    .fillMaxWidth(0.92f)
                    .padding(horizontal = 12.dp),
                shape = androidx.compose.foundation.shape.RoundedCornerShape(20.dp),
                color = androidx.compose.material3.MaterialTheme.colorScheme.surface,
                tonalElevation = 6.dp,
                shadowElevation = 24.dp
            ) {
                androidx.compose.foundation.layout.Column(
                    modifier = androidx.compose.ui.Modifier.padding(20.dp)
                ) {
                    // 顶部：图标 + 标题 + 版本号徽章
                    androidx.compose.foundation.layout.Row(
                        verticalAlignment = androidx.compose.ui.Alignment.CenterVertically
                    ) {
                        androidx.compose.foundation.layout.Box(
                            modifier = androidx.compose.ui.Modifier
                                .size(44.dp)
                                .background(
                                    androidx.compose.material3.MaterialTheme.colorScheme.primary.copy(alpha = 0.14f),
                                    androidx.compose.foundation.shape.RoundedCornerShape(12.dp)
                                ),
                            contentAlignment = androidx.compose.ui.Alignment.Center
                        ) {
                            androidx.compose.material3.Icon(
                                imageVector = androidx.compose.material.icons.Icons.Outlined.SystemUpdateAlt,
                                contentDescription = null,
                                tint = androidx.compose.material3.MaterialTheme.colorScheme.primary
                            )
                        }
                        androidx.compose.foundation.layout.Spacer(Modifier.width(12.dp))
                        androidx.compose.foundation.layout.Column(Modifier.weight(1f)) {
                            androidx.compose.material3.Text(
                                update.title.ifBlank { "发现新版本" },
                                style = androidx.compose.material3.MaterialTheme.typography.titleMedium,
                                fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold
                            )
                            androidx.compose.foundation.layout.Row(
                                verticalAlignment = androidx.compose.ui.Alignment.CenterVertically
                            ) {
                                androidx.compose.material3.Text(
                                    "v${update.latestVersion}",
                                    style = androidx.compose.material3.MaterialTheme.typography.labelMedium,
                                    color = androidx.compose.material3.MaterialTheme.colorScheme.primary,
                                    fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold
                                )
                                val sizeMb = update.fileSize / 1024.0 / 1024.0
                                if (sizeMb > 0.0) {
                                    androidx.compose.foundation.layout.Spacer(Modifier.width(8.dp))
                                    androidx.compose.material3.Text(
                                        "·  %.1f MB".format(sizeMb),
                                        style = androidx.compose.material3.MaterialTheme.typography.labelSmall,
                                        color = androidx.compose.material3.MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }
                        if (!isForce && !isDownloading) {
                            androidx.compose.material3.IconButton(onClick = onDismiss) {
                                androidx.compose.material3.Icon(
                                    imageVector = androidx.compose.material.icons.Icons.Outlined.Close,
                                    contentDescription = "关闭",
                                    tint = androidx.compose.material3.MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }

                    androidx.compose.foundation.layout.Spacer(Modifier.height(14.dp))

                    // 描述文案 / Changelog
                    if (update.message.isNotBlank()) {
                        androidx.compose.material3.Text(
                            update.message,
                            style = androidx.compose.material3.MaterialTheme.typography.bodyMedium,
                            color = androidx.compose.material3.MaterialTheme.colorScheme.onSurface
                        )
                        androidx.compose.foundation.layout.Spacer(Modifier.height(8.dp))
                    }
                    if (update.changelog.isNotEmpty()) {
                        androidx.compose.foundation.layout.Column(
                            verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(4.dp)
                        ) {
                            update.changelog.take(8).forEach { line ->
                                androidx.compose.foundation.layout.Row {
                                    androidx.compose.material3.Text(
                                        "·  ",
                                        color = androidx.compose.material3.MaterialTheme.colorScheme.primary
                                    )
                                    androidx.compose.material3.Text(
                                        line,
                                        style = androidx.compose.material3.MaterialTheme.typography.bodySmall,
                                        color = androidx.compose.material3.MaterialTheme.colorScheme.onSurface
                                    )
                                }
                            }
                        }
                    }

                    // 下载进度区块
                    if (isDownloading || progress.percent == 100) {
                        androidx.compose.foundation.layout.Spacer(Modifier.height(14.dp))
                        androidx.compose.foundation.layout.Box(
                            modifier = androidx.compose.ui.Modifier
                                .fillMaxWidth()
                                .background(
                                    androidx.compose.material3.MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                                    androidx.compose.foundation.shape.RoundedCornerShape(12.dp)
                                )
                                .padding(horizontal = 14.dp, vertical = 12.dp)
                        ) {
                            androidx.compose.foundation.layout.Column {
                                androidx.compose.foundation.layout.Row(
                                    verticalAlignment = androidx.compose.ui.Alignment.CenterVertically
                                ) {
                                    androidx.compose.material3.Text(
                                        progress.status.ifBlank { "正在下载…" },
                                        style = androidx.compose.material3.MaterialTheme.typography.labelMedium,
                                        color = androidx.compose.material3.MaterialTheme.colorScheme.onSurface,
                                        modifier = Modifier.weight(1f)
                                    )
                                    androidx.compose.material3.Text(
                                        if (progress.percent >= 0) "${progress.percent}%" else "...",
                                        style = androidx.compose.material3.MaterialTheme.typography.labelMedium,
                                        color = androidx.compose.material3.MaterialTheme.colorScheme.primary,
                                        fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold
                                    )
                                }
                                androidx.compose.foundation.layout.Spacer(Modifier.height(8.dp))
                                if (progress.percent >= 0) {
                                    androidx.compose.material3.LinearProgressIndicator(
                                        progress = { progress.percent / 100f },
                                        modifier = Modifier.fillMaxWidth(),
                                        color = androidx.compose.material3.MaterialTheme.colorScheme.primary,
                                        trackColor = androidx.compose.material3.MaterialTheme.colorScheme.surface
                                    )
                                } else {
                                    androidx.compose.material3.LinearProgressIndicator(
                                        modifier = Modifier.fillMaxWidth(),
                                        color = androidx.compose.material3.MaterialTheme.colorScheme.primary,
                                        trackColor = androidx.compose.material3.MaterialTheme.colorScheme.surface
                                    )
                                }
                                if (progress.totalBytes > 0L) {
                                    androidx.compose.foundation.layout.Spacer(Modifier.height(6.dp))
                                    val mb = 1024.0 * 1024.0
                                    androidx.compose.material3.Text(
                                        "%.1f / %.1f MB".format(progress.downloadedBytes / mb, progress.totalBytes / mb),
                                        style = androidx.compose.material3.MaterialTheme.typography.labelSmall,
                                        color = androidx.compose.material3.MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                            }
                        }
                    }

                    androidx.compose.foundation.layout.Spacer(Modifier.height(16.dp))

                    // 操作按钮
                    androidx.compose.foundation.layout.Row(
                        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(8.dp)
                    ) {
                        if (!isForce && !isDownloading && !isFinished) {
                            androidx.compose.material3.OutlinedButton(
                                onClick = onSkipThisVersion,
                                modifier = Modifier.weight(1f)
                            ) {
                                androidx.compose.material3.Text("跳过此版本")
                            }
                        }
                        when {
                            isFinished -> {
                                androidx.compose.material3.Button(
                                    onClick = onDismiss,
                                    modifier = Modifier.weight(1.5f)
                                ) {
                                    androidx.compose.material3.Text("已开始安装")
                                }
                            }
                            isDownloading -> {
                                androidx.compose.material3.Button(
                                    onClick = {},
                                    enabled = false,
                                    modifier = Modifier.weight(1.5f)
                                ) {
                                    androidx.compose.material3.Text("下载中…")
                                }
                            }
                            else -> {
                                androidx.compose.material3.Button(
                                    onClick = onDownload,
                                    modifier = Modifier.weight(1.5f),
                                    colors = androidx.compose.material3.ButtonDefaults.buttonColors(
                                        containerColor = androidx.compose.material3.MaterialTheme.colorScheme.primary
                                    )
                                ) {
                                    androidx.compose.material3.Icon(
                                        imageVector = androidx.compose.material.icons.Icons.Outlined.Download,
                                        contentDescription = null,
                                        modifier = Modifier.size(18.dp)
                                    )
                                    androidx.compose.foundation.layout.Spacer(Modifier.width(6.dp))
                                    androidx.compose.material3.Text("立即更新")
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun switchTab(nav: NavHostController, route: String) {
    BottomBarVisibility.visible = true
    nav.navigate(route) {
        popUpTo(nav.graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

@Composable
private fun AppBottomBar(nav: NavHostController) {
    val backStack by nav.currentBackStackEntryAsState()
    val current = backStack?.destination?.route ?: Routes.HOME
    if (
        current.startsWith("player") || current.startsWith("detail") ||
        current == Routes.LOGIN || current == Routes.SETTINGS ||
        current == Routes.FAVORITES || current == Routes.DOWNLOADS ||
        current == Routes.FOLLOWS
    ) return
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val prefs = androidx.compose.runtime.remember { com.yunqi.video.app.native.data.Prefs.get(ctx) }
    // 监听用户改 settings：tabBarAlwaysVisible
    var alwaysVisible by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(prefs.tabBarAlwaysVisible) }
    androidx.compose.runtime.DisposableEffect(prefs) {
        val sp = ctx.applicationContext.getSharedPreferences("yunqi_native_prefs", android.content.Context.MODE_PRIVATE)
        val listener = android.content.SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            if (key == "tabbar_always_visible") alwaysVisible = prefs.tabBarAlwaysVisible
        }
        sp.registerOnSharedPreferenceChangeListener(listener)
        onDispose { sp.unregisterOnSharedPreferenceChangeListener(listener) }
    }
    val visible = alwaysVisible || BottomBarVisibility.visible
    androidx.compose.animation.AnimatedVisibility(
        visible = visible,
        enter = androidx.compose.animation.slideInVertically(initialOffsetY = { it }) + androidx.compose.animation.fadeIn(),
        exit = androidx.compose.animation.slideOutVertically(targetOffsetY = { it }) + androidx.compose.animation.fadeOut()
    ) {
        NavigationBar(
            containerColor = MaterialTheme.colorScheme.surface,
            tonalElevation = androidx.compose.ui.unit.Dp(0f)
        ) {
            tabs.forEach { (route, label, icon) ->
                NavigationBarItem(
                    selected = current == route,
                    onClick = { switchTab(nav, route) },
                    icon = { Icon(icon, null) },
                    label = { Text(label) },
                    colors = NavigationBarItemDefaults.colors(
                        selectedIconColor = MaterialTheme.colorScheme.primary,
                        selectedTextColor = MaterialTheme.colorScheme.primary,
                        indicatorColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.10f),
                        unselectedIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
                        unselectedTextColor = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                )
            }
        }
    }
}

/**
 * 全局共享的"底部 tab 栏是否显示"状态。
 * 当用户在设置里关掉"始终显示"时，HomeScreen/SearchScreen/HistoryScreen/ProfileScreen
 * 的 LazyColumn 通过 nestedScroll 推这个 visible 标志：向下滚 -> false，向上滚 -> true。
 */
object BottomBarVisibility {
    var visible by androidx.compose.runtime.mutableStateOf(true)
}

/**
 * 给 LazyColumn 用的 NestedScroll：累计滚动方向，超过阈值就反转 BottomBarVisibility.
 */
@Composable
fun rememberHideTabBarOnScroll(): androidx.compose.ui.input.nestedscroll.NestedScrollConnection {
    return androidx.compose.runtime.remember {
        object : androidx.compose.ui.input.nestedscroll.NestedScrollConnection {
            override fun onPreScroll(
                available: androidx.compose.ui.geometry.Offset,
                source: androidx.compose.ui.input.nestedscroll.NestedScrollSource
            ): androidx.compose.ui.geometry.Offset {
                val dy = available.y
                if (dy < -8f) BottomBarVisibility.visible = false
                else if (dy > 8f) BottomBarVisibility.visible = true
                return androidx.compose.ui.geometry.Offset.Zero
            }
        }
    }
}

private fun decode(value: String?): String =
    runCatching { URLDecoder.decode(value ?: "", "UTF-8") }.getOrDefault(value ?: "").trim()
