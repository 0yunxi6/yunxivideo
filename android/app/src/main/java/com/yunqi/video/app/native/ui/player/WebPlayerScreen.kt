package com.yunqi.video.app.native.ui.player

import android.annotation.SuppressLint
import android.Manifest
import android.app.Activity
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Cast
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.PlaylistPlay
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.SwapHoriz
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.core.content.ContextCompat
import com.yunqi.video.app.native.NativeMainActivity
import com.yunqi.video.app.native.cast.CastBridge
import com.yunqi.video.app.native.data.Episode
import com.yunqi.video.app.native.data.HistoryItem
import com.yunqi.video.app.native.ui.AppViewModel
import com.yunqi.video.app.native.util.TitleSanitizer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** Mobile Chrome identity keeps parser pages responsive while the tuner retains HD HLS levels. */
internal const val MOBILE_USER_AGENT =
    "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 YunqiVideo/1.0.61"

/**
 * WebView 播放屏：和老 app / 网页保持一致，加载用户配置好的解析接口。
 *
 * 关键修复：parsers 列表为空时显示 Loading，等 settings 拉完再加载，
 * 不再 fallback 到原始视频链接（之前会显示「原始链接」并打开腾讯视频原页）。
 */
@Composable
fun WebPlayerScreen(
    sourceUrl: String,
    title: String,
    platform: String,
    seriesTitle: String,
    initialApiIndex: Int,
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onPickEpisode: (Episode) -> Unit
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val state by viewModel.state.collectAsStateWithLifecycle()
    val parsers = remember(state.settings.parserApis) {
        listOfNotNull(
            com.yunqi.video.app.native.parser.ParserPlaybackPolicy.selectDefaultA(
                state.settings.parserApis
            )
        )
    }
    val scope = rememberCoroutineScope()

    var apiIndex by remember { mutableStateOf(initialApiIndex.coerceIn(0, (parsers.size - 1).coerceAtLeast(0))) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var slowHint by remember { mutableStateOf(false) }
    var pickerOpen by remember { mutableStateOf(false) }
    var episodesOpen by remember { mutableStateOf(false) }
    var castOpen by remember { mutableStateOf(false) }
    var castDevices by remember { mutableStateOf<List<CastBridge.Device>>(emptyList()) }
    var castScanning by remember { mutableStateOf(false) }
    var castPreparing by remember { mutableStateOf(false) }
    var castStatus by remember { mutableStateOf<String?>(null) }
    var activeCastDevice by remember { mutableStateOf<CastBridge.Device?>(null) }
    var episodes by remember { mutableStateOf<List<Episode>>(emptyList()) }
    var loadingEpisodes by remember { mutableStateOf(false) }
    // 单击显/隐顶部控制栏（默认显示）。不做定时自动隐藏：避免解析站跨域 iframe 收不到
    // 点击手势时，顶部栏（含返回按钮）被隐藏后无法再唤出。
    var controlsVisible by remember { mutableStateOf(true) }

    val castBridge = remember { CastBridge(context) }

    fun scanCastDevices() {
        if (castScanning) return
        castScanning = true
        scope.launch {
            val result = withContext(Dispatchers.IO) { castBridge.scan() }
            castDevices = result.getOrDefault(emptyList())
            castScanning = false
        }
    }

    val nearbyDevicePermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) {
            castOpen = true
            scanCastDevices()
        } else {
            viewModel.pushToast("请允许附近设备权限后再搜索电视")
        }
    }

    // 注入到解析页的点击手势会通过 JS 桥回调到这里：单击切换控制栏，双击退出全屏。
    // 用 remember 持有，字段每次重组刷新，保证 JS 调到的始终是最新逻辑。
    val gestureHandler = remember {
        object {
            var onSingle: () -> Unit = {}
            var onDouble: () -> Unit = {}
        }
    }
    gestureHandler.onSingle = { controlsVisible = !controlsVisible }
    gestureHandler.onDouble = { onBack() }

    var fullscreenContainer by remember { mutableStateOf<FrameLayout?>(null) }
    var savedFullscreenOrientation by remember { mutableStateOf<Int?>(null) }

    // Keep the player inside the native portrait page. The parser must not force a web fullscreen.
    DisposableEffect(activity) {
        val pip = activity as? NativeMainActivity
        pip?.pipAllowed = com.yunqi.video.app.native.data.Prefs.get(context).pipEnabled
        onDispose {
            pip?.pipAllowed = false
        }
    }

    if (parsers.isEmpty()) {
        Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                CircularProgressIndicator(color = MaterialTheme.colorScheme.primary, strokeWidth = 2.dp)
                Spacer(Modifier.height(12.dp))
                Text("正在准备解析线路…", color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.bodySmall)
            }
        }
        return
    }

    val currentApi = parsers.getOrNull(apiIndex.coerceIn(0, (parsers.size - 1).coerceAtLeast(0)))
        ?: com.yunqi.video.app.native.data.ParserApi("解析线路", "")
    val playerUrl = currentApi.fullUrl(sourceUrl)
    val currentLineName = currentApi.name

    // 进页落历史
    DisposableEffect(sourceUrl) {
        if (sourceUrl.isNotBlank()) {
            viewModel.savePlayback(
                HistoryItem(
                    id = "",
                    title = title,
                    seriesTitle = seriesTitle.ifBlank { title },
                    episode = "",
                    sourceUrl = sourceUrl,
                    platform = platform,
                    cover = viewModel.lookupCoverByTitle(seriesTitle.ifBlank { title }),
                    playCount = 1,
                    time = System.currentTimeMillis(),
                    apiUrl = currentApi.url,
                    apiName = currentApi.name
                )
            )
            viewModel.reportActivity("PLAY_VIDEO")
        }
        onDispose { }
    }

    // WebView 实例长寿（重组不重建），不然每次切换 Composable 状态都会重新加载视频
    val webView = remember(context) { createWebView(context, sourceUrl) { isLoading, errMsg ->
        loading = isLoading
        error = errMsg
    } }

    // 注册点击手势 JS 桥（单击/双击回调到 gestureHandler）
    DisposableEffect(webView) {
        webView.addJavascriptInterface(
            object {
                @android.webkit.JavascriptInterface
                fun single() { webView.post { gestureHandler.onSingle() } }

                @android.webkit.JavascriptInterface
                fun double() { webView.post { gestureHandler.onDouble() } }
            },
            "YunqiGesture"
        )
        onDispose { webView.removeJavascriptInterface("YunqiGesture") }
    }

    // 切换线路时只 loadUrl，不重建
    LaunchedEffect(playerUrl) {
        slowHint = false
        if (playerUrl.isNotBlank()) webView.loadUrl(playerUrl)
    }

    // Parser pages may finish their document load while the embedded player is
    // still blocked. Keep playback non-destructive and offer the next line
    // before the user is left watching an endless spinner.
    LaunchedEffect(playerUrl) {
        delay(18_000)
        slowHint = true
        delay(7_000)
        if (loading && apiIndex < parsers.lastIndex) {
            apiIndex += 1
            slowHint = false
            error = null
        }
    }

    // 页面加载完成后注入点击手势监听（不拦截解析站自身控制，仅作显隐/退出信号）
    LaunchedEffect(loading) {
        if (!loading) webView.evaluateJavascript(buildGestureJs(), null)
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                FrameLayout(ctx).apply {
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    setBackgroundColor(android.graphics.Color.BLACK)
                    if (webView.parent == null) addView(webView)
                    webView.webChromeClient = object : WebChromeClient() {
                        private var customCallback: CustomViewCallback? = null

                        override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                            val host = activity
                            val decor = host?.window?.decorView as? ViewGroup
                            if (host == null || view == null || decor == null || customCallback != null || fullscreenContainer != null) {
                                callback?.onCustomViewHidden()
                                return
                            }
                            val container = FrameLayout(host).apply {
                                setBackgroundColor(android.graphics.Color.BLACK)
                                layoutParams = ViewGroup.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                )
                                addView(view)
                            }
                            decor.addView(container)
                            fullscreenContainer = container
                            savedFullscreenOrientation = host.requestedOrientation
                            host.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                            applyWebPlayerImmersive(host, true)
                            customCallback = callback
                        }

                        override fun onHideCustomView() {
                            val host = activity
                            fullscreenContainer?.let { container ->
                                (host?.window?.decorView as? ViewGroup)?.removeView(container)
                            }
                            fullscreenContainer = null
                            savedFullscreenOrientation?.let { host?.requestedOrientation = it }
                            savedFullscreenOrientation = null
                            host?.let { applyWebPlayerImmersive(it, false) }
                            customCallback?.onCustomViewHidden()
                            customCallback = null
                        }
                    }
                }
            }
        )

        if (controlsVisible) {
            // 顶部渐变背景：避免播放亮画面时白图标看不清
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(72.dp)
                    .background(
                        Brush.verticalGradient(
                            0f to Color.Black.copy(alpha = 0.55f),
                            1f to Color.Transparent
                        )
                    )
            )
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Outlined.ArrowBack, null, tint = Color.White)
                }
                Column(Modifier.weight(1f)) {
                    Text(
                        TitleSanitizer.clean(title).ifBlank { "正在播放" },
                        color = Color.White,
                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        currentLineName,
                        color = Color.White.copy(alpha = 0.6f),
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = 1
                    )
                }
                IconButton(onClick = {
                    episodesOpen = true
                    if (episodes.isEmpty() && !loadingEpisodes) {
                        val keywordTitle = TitleSanitizer.clean(seriesTitle.ifBlank { title })
                        if (keywordTitle.isNotBlank()) {
                            loadingEpisodes = true
                            scope.launch {
                                viewModel.episodes(platform, keywordTitle).onSuccess { result ->
                                    episodes = sanitizeEpisodes(result.items, result.total)
                                }
                                loadingEpisodes = false
                            }
                        }
                    }
                }) {
                    Icon(Icons.Outlined.PlaylistPlay, null, tint = Color.White)
                }
                IconButton(onClick = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                        ContextCompat.checkSelfPermission(
                            context,
                            Manifest.permission.NEARBY_WIFI_DEVICES,
                        ) != PackageManager.PERMISSION_GRANTED
                    ) {
                        nearbyDevicePermission.launch(Manifest.permission.NEARBY_WIFI_DEVICES)
                        return@IconButton
                    }
                    castOpen = true
                    castStatus = if (
                        com.yunqi.video.app.native.parser.MediaUrlCache.getCastable(sourceUrl) == null
                    ) "正在等待播放器获取可投屏视频流…" else null
                    if (castDevices.isEmpty()) scanCastDevices()
                }) {
                    Icon(Icons.Outlined.Cast, null, tint = Color.White)
                }
                // 下载本集：用 ParserSniffer 嗅探真实媒体 URL,后台下载
                IconButton(onClick = {
                    if (activity == null) return@IconButton
                    if (sourceUrl.isBlank()) {
                        viewModel.pushToast("当前没有可下载的内容")
                        return@IconButton
                    }
                    val displayTitle = TitleSanitizer.clean(seriesTitle.ifBlank { title })
                    com.yunqi.video.app.native.download.VideoDownloader.enqueue(
                        activity = activity,
                        sourceUrl = sourceUrl,
                        title = title,
                        seriesTitle = displayTitle,
                        episode = "",
                        cover = viewModel.lookupCoverByTitle(displayTitle),
                        platform = platform,
                        parsers = parsers
                    )
                    viewModel.pushToast("已加入下载，可到「我的下载」查看进度")
                    viewModel.reportActivity("DOWNLOAD_VIDEO")
                }) {
                    Icon(Icons.Outlined.Download, null, tint = Color.White)
                }
                if (parsers.size > 1) {
                    IconButton(onClick = { pickerOpen = true }) {
                        Icon(Icons.Outlined.SwapHoriz, null, tint = Color.White)
                    }
                }
                IconButton(onClick = {
                    webView.reload()
                    error = null
                    viewModel.reportActivity("REFRESH_PLAYER")
                }) {
                    Icon(Icons.Outlined.Refresh, null, tint = Color.White)
                }
            }
        }

        if (loading && error == null) {
            Box(Modifier.align(Alignment.Center)) {
                CircularProgressIndicator(color = MaterialTheme.colorScheme.primary, strokeWidth = 2.dp)
            }
        }
        if (slowHint && error == null) {
            Box(
                Modifier
                    .align(Alignment.BottomCenter)
                    .padding(horizontal = 16.dp, vertical = 28.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(Color.Black.copy(alpha = 0.74f))
                    .padding(horizontal = 12.dp, vertical = 6.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "画面仍在加载？",
                        color = Color.White.copy(alpha = 0.82f),
                        style = MaterialTheme.typography.bodySmall
                    )
                    TextButton(onClick = {
                        slowHint = false
                        if (apiIndex < parsers.lastIndex) {
                            apiIndex += 1
                        } else {
                            webView.reload()
                        }
                        loading = true
                        error = null
                    }) {
                        Text(
                            if (apiIndex < parsers.lastIndex) "换线路" else "重新加载",
                            color = Color.White,
                        )
                    }
                }
            }
        }
        if (error != null) {
            Box(
                Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.6f)),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text("播放失败", color = Color.White, style = MaterialTheme.typography.titleLarge)
                    Text(error ?: "", color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (parsers.size > 1 && apiIndex < parsers.lastIndex) {
                            TextButton(onClick = {
                                apiIndex += 1
                                error = null
                                loading = true
                            }) { Text("换下一条线路", color = Color.White) }
                        }
                        TextButton(onClick = {
                            error = null
                            loading = true
                            webView.reload()
                        }) { Text("重试", color = Color.White) }
                        TextButton(onClick = onBack) { Text("返回", color = Color.White) }
                    }
                }
            }
        }
    }

    if (pickerOpen) {
        AlertDialog(
            onDismissRequest = { pickerOpen = false },
            title = { Text("切换解析线路") },
            text = {
                Column {
                    parsers.forEachIndexed { index, p ->
                        Row(
                            Modifier.fillMaxWidth()
                                .clickable {
                                    apiIndex = index
                                    error = null
                                    loading = true
                                    pickerOpen = false
                                }
                                .padding(vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            RadioButton(selected = index == apiIndex, onClick = null)
                            Spacer(Modifier.size(8.dp))
                            Column(Modifier.weight(1f)) {
                                // 只显示线路名字，不暴露解析站 URL（与 EmbeddedPlayer 对齐）
                                Text(p.name, style = MaterialTheme.typography.titleMedium)
                            }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { pickerOpen = false }) { Text("关闭") } }
        )
    }

    if (episodesOpen) {
        AlertDialog(
            onDismissRequest = { episodesOpen = false },
            title = { Text(TitleSanitizer.clean(seriesTitle.ifBlank { title }).ifBlank { "选集" }) },
            text = {
                when {
                    loadingEpisodes -> Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.size(8.dp))
                        Text("正在拉取剧集…", style = MaterialTheme.typography.bodySmall)
                    }
                    episodes.isEmpty() -> Text("没有找到剧集", style = MaterialTheme.typography.bodySmall)
                    else -> {
                        val rowsBy5 = remember(episodes) { episodes.chunked(5) }
                        LazyColumn(Modifier.fillMaxWidth().heightIn(min = 60.dp, max = 360.dp)) {
                            items(rowsBy5.size) { rowIndex ->
                                val row = rowsBy5[rowIndex]
                                Row(
                                    Modifier.fillMaxWidth().padding(vertical = 4.dp),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    for (ep in row) {
                                        Box(
                                            Modifier
                                                .weight(1f)
                                                .height(40.dp)
                                                .clip(RoundedCornerShape(8.dp))
                                                .background(MaterialTheme.colorScheme.surfaceVariant)
                                                .clickable {
                                                    episodesOpen = false
                                                    onPickEpisode(ep)
                                                },
                                            contentAlignment = Alignment.Center
                                        ) {
                                            Text(
                                                ep.label,
                                                style = MaterialTheme.typography.titleMedium,
                                                color = MaterialTheme.colorScheme.onSurface,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }
                                    repeat(5 - row.size) { Box(Modifier.weight(1f)) }
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { episodesOpen = false }) { Text("关闭") } }
        )
    }

    if (castOpen) {
        AlertDialog(
            onDismissRequest = { castOpen = false; castStatus = null },
            confirmButton = { TextButton(onClick = { castOpen = false; castStatus = null }) { Text("关闭") } },
            dismissButton = {
                if (activeCastDevice != null) {
                    TextButton(onClick = {
                        val device = activeCastDevice ?: return@TextButton
                        castStatus = "正在停止投屏…"
                        scope.launch {
                            val result = withContext(Dispatchers.IO) { castBridge.stop(device.id) }
                            activeCastDevice = null
                            castStatus = if (result.isSuccess) "已停止投屏" else "停止投屏失败，请使用电视遥控器停止"
                        }
                    }) { Text("停止投屏") }
                } else {
                    TextButton(onClick = {
                        castDevices = emptyList()
                        scanCastDevices()
                    }) { Text(if (castScanning) "扫描中…" else "重新扫描") }
                }
            },
            title = { Text("投屏到设备") },
            text = {
                Column(Modifier.fillMaxWidth()) {
                    if (castScanning && castDevices.isEmpty()) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.size(8.dp))
                            Text("正在扫描同一 Wi-Fi 下的电视…", style = MaterialTheme.typography.bodySmall)
                        }
                    } else if (castDevices.isEmpty()) {
                        Text("没有找到可投屏的设备。请确认电视已开启且在同一 Wi-Fi。", style = MaterialTheme.typography.bodySmall)
                    } else {
                        LazyColumn(Modifier.fillMaxWidth().heightIn(min = 60.dp, max = 280.dp)) {
                            items(castDevices) { d ->
                                Row(
                                    Modifier.fillMaxWidth()
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable(enabled = !castPreparing) {
                                            scope.launch {
                                                castPreparing = true
                                                castStatus = "正在准备可投屏视频流…"
                                                val mediaUrl = resolveCastMediaUrl(viewModel, activity, sourceUrl)
                                                if (mediaUrl.isBlank()) {
                                                    castStatus = "未获取到可投屏视频流，请先播放几秒后重试"
                                                    castPreparing = false
                                                    viewModel.reportActivity("CAST_ERROR")
                                                    return@launch
                                                }
                                                castStatus = "正在投屏到 ${d.name}…"
                                                val cookie = CookieManager.getInstance().getCookie(mediaUrl).orEmpty()
                                                val headers = buildMap {
                                                    put("Referer", playerUrl)
                                                    put("User-Agent", MOBILE_USER_AGENT)
                                                    if (cookie.isNotBlank()) put("Cookie", cookie)
                                                }
                                                val result = withContext(Dispatchers.IO) {
                                                    castBridge.cast(
                                                        deviceId = d.id,
                                                        mediaUrl = mediaUrl,
                                                        title = title.ifBlank { "云栖Video" },
                                                        mimeType = com.yunqi.video.app.native.parser.MediaUrlCache.mimeType(mediaUrl),
                                                        headers = headers,
                                                    )
                                                }
                                                activeCastDevice = if (result.isSuccess) d else null
                                                castStatus = if (result.isSuccess) "已开始投屏，手机可继续控制播放"
                                                else (result.exceptionOrNull()?.message ?: "投屏失败")
                                                castPreparing = false
                                                viewModel.reportActivity(if (result.isSuccess) "CAST_VIDEO" else "CAST_ERROR")
                                            }
                                        }
                                        .padding(horizontal = 8.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Icon(Icons.Outlined.Cast, null, tint = MaterialTheme.colorScheme.primary)
                                    Spacer(Modifier.size(8.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(d.name, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 1)
                                        Text(d.location, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                                    }
                                }
                            }
                        }
                    }
                    if (castStatus != null) {
                        Spacer(Modifier.height(10.dp))
                        Text(castStatus!!, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                    }
                }
            }
        )
    }

    DisposableEffect(Unit) {
        onDispose {
            fullscreenContainer?.let { container ->
                (activity?.window?.decorView as? ViewGroup)?.removeView(container)
            }
            savedFullscreenOrientation?.let { activity?.requestedOrientation = it }
            activity?.let { applyWebPlayerImmersive(it, false) }
            runCatching {
                (webView.parent as? ViewGroup)?.removeView(webView)
                webView.stopLoading()
                webView.loadUrl("about:blank")
                webView.destroy()
            }
        }
    }
}

internal suspend fun resolveCastMediaUrl(
    viewModel: AppViewModel,
    activity: Activity?,
    sourceUrl: String,
): String {
    com.yunqi.video.app.native.parser.MediaUrlCache.getCastable(sourceUrl)?.let { return it }
    if (activity == null || sourceUrl.isBlank()) return ""

    val sniffed = runCatching {
        withTimeoutOrNull(20_000) {
            viewModel.sniff(activity, sourceUrl)
        }.orEmpty()
    }.getOrDefault("")
    if (com.yunqi.video.app.native.parser.MediaUrlCache.isCastableUrl(sniffed)) {
        com.yunqi.video.app.native.parser.MediaUrlCache.put(sourceUrl, sniffed)
        return sniffed
    }
    return com.yunqi.video.app.native.parser.MediaUrlCache.getCastable(sourceUrl).orEmpty()
}

@SuppressLint("SetJavaScriptEnabled")
private fun createWebView(
    context: android.content.Context,
    sourceUrl: String,
    onState: (loading: Boolean, error: String?) -> Unit
): WebView {
    val webView = WebView(context)
    webView.layoutParams = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
    )
    webView.setBackgroundColor(android.graphics.Color.BLACK)
    val s: WebSettings = webView.settings
    s.javaScriptEnabled = true
    s.domStorageEnabled = true
    @Suppress("DEPRECATION") s.databaseEnabled = true
    s.mediaPlaybackRequiresUserGesture = false
    s.loadWithOverviewMode = true
    s.useWideViewPort = true
    s.allowFileAccess = false
    s.allowContentAccess = false
    s.javaScriptCanOpenWindowsAutomatically = true
    s.setSupportMultipleWindows(true)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) s.safeBrowsingEnabled = true
    s.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
    s.userAgentString = MOBILE_USER_AGENT
    s.loadWithOverviewMode = true
    s.textZoom = 100
    s.setSupportZoom(false)
    PlayerWebViewTuner.tune(webView)
    CookieManager.getInstance().setAcceptCookie(true)
    CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

    webView.webViewClient = object : WebViewClient() {
        override fun shouldInterceptRequest(
            view: WebView?,
            request: android.webkit.WebResourceRequest?
        ): android.webkit.WebResourceResponse? {
            val u = request?.url?.toString().orEmpty()
            if (u.isNotEmpty() && com.yunqi.video.app.native.parser.MediaUrlCache.isMediaUrl(u)) {
                com.yunqi.video.app.native.parser.MediaUrlCache.put(sourceUrl, u)
            }
            return null
        }
        override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
            onState(true, null)
        }
        override fun onPageFinished(view: WebView?, url: String?) {
            onState(false, null)
        }
        override fun onReceivedError(
            view: WebView?,
            request: android.webkit.WebResourceRequest?,
            error: android.webkit.WebResourceError?
        ) {
            if (request?.isForMainFrame == true) {
                onState(false, error?.description?.toString() ?: "无法加载播放页")
            }
        }
    }
    return webView
}

/**
 * 注入到解析页的点击手势监听：用捕获阶段监听 click，但不 preventDefault/stopPropagation，
 * 所以解析站自身的播放控制照常工作；这里只用单击/双击的时间差来给原生发信号：
 *  - 单击 → 切换顶部控制栏显隐
 *  - 双击 → 退出全屏
 * 局限：解析站若把 video 放在跨域 iframe 内，点击不会冒泡到顶层文档，手势可能不触发。
 */
internal fun buildGestureJs(): String = """
    (function(){
      try {
        if (window.__yunqiGestureHooked__) return;
        window.__yunqiGestureHooked__ = true;
        var last = 0, timer = null;
        function fire(kind){
          try {
            if (window.YunqiGesture) {
              if (kind === 'dbl') YunqiGesture.double(); else YunqiGesture.single();
            }
          } catch(e){}
        }
        document.addEventListener('click', function(){
          var now = Date.now();
          if (now - last < 300) {
            if (timer) { clearTimeout(timer); timer = null; }
            last = 0;
            fire('dbl');
          } else {
            last = now;
            if (timer) clearTimeout(timer);
            timer = setTimeout(function(){ timer = null; fire('single'); }, 300);
          }
        }, true);
      } catch(e){}
    })();
""".trimIndent()

/** 集数清洗：去重 + 排序 + 排除非正片 + 截断到总集数。 */
private fun applyWebPlayerImmersive(activity: Activity, on: Boolean) {
    val window = activity.window
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val controller = window.insetsController ?: return
        if (on) {
            controller.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
            controller.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        } else {
            controller.show(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
        }
    } else {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = if (on) {
            View.SYSTEM_UI_FLAG_FULLSCREEN or
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        } else 0
    }
}

private fun sanitizeEpisodes(items: List<Episode>, total: Int): List<Episode> {
    if (items.isEmpty()) return emptyList()
    val nonContent = Regex("(片头|片尾|预告|花絮|二次创作|番外|PV|MV|主题曲|彩蛋|抢先看|看点)", RegexOption.IGNORE_CASE)
    val seen = HashSet<String>()
    val cleaned = items
        .asSequence()
        .filter { it.url.isNotBlank() }
        .filter { seen.add(it.url) }
        .filter { ep ->
            val label = (ep.episode + " " + ep.title).trim()
            label.isBlank() || !nonContent.containsMatchIn(label)
        }
        .sortedBy { if (it.episodeNumber > 0) it.episodeNumber else Int.MAX_VALUE }
        .toList()
    val limit = if (total in 1..2000) total else cleaned.size
    return cleaned.take(limit)
}
