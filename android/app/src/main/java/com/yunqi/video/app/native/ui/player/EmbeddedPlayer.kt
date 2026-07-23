package com.yunqi.video.app.native.ui.player

import android.annotation.SuppressLint
import android.Manifest
import android.app.Activity
import android.content.Context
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
import androidx.compose.material.icons.outlined.Cast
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
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.core.content.ContextCompat
import com.yunqi.video.app.native.cast.CastBridge
import com.yunqi.video.app.native.data.ParserApi
import com.yunqi.video.app.native.ui.AppViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * 内联播放器：嵌在详情页"海报位"。点剧集换 url，海报位就地切换。
 *
 * 设计要点：
 *  - 解析站自身播放器右下角保留正常全屏，不再跳到独立的整页 WebPlayerScreen。
 *  - 通过 WebChromeClient 的 onShowCustomView 处理播放器全屏请求，
 *    把 fullscreen view 接到 Activity decorView 上，并把方向锁横、隐藏系统栏。
 *  - 投屏（Cast）按钮放在这里，不需要走全屏。
 *  - 解析线路弹窗只展示线路名字，不暴露 URL（避免泄露解析站地址）。
 */
@Composable
fun EmbeddedPlayer(
    sourceUrl: String,
    parsers: List<ParserApi>,
    title: String = "",
    viewModel: AppViewModel,
    initialApiIndex: Int = 0,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val scope = rememberCoroutineScope()
    if (parsers.isEmpty() || sourceUrl.isBlank()) {
        Box(modifier.background(Color.Black), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                CircularProgressIndicator(color = MaterialTheme.colorScheme.primary, strokeWidth = 2.dp)
                Spacer(Modifier.height(8.dp))
                Text(
                    if (parsers.isEmpty()) "正在准备解析线路…" else "等待选集",
                    color = Color.White.copy(alpha = 0.7f),
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }
        return
    }

    var apiIndex by remember(parsers) { mutableStateOf(initialApiIndex.coerceIn(0, parsers.lastIndex)) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var pickerOpen by remember { mutableStateOf(false) }

    // 投屏
    val castBridge = remember { CastBridge(context) }
    var castOpen by remember { mutableStateOf(false) }
    var castDevices by remember { mutableStateOf<List<CastBridge.Device>>(emptyList()) }
    var castScanning by remember { mutableStateOf(false) }
    var castPreparing by remember { mutableStateOf(false) }
    var castStatus by remember { mutableStateOf<String?>(null) }
    var activeCastDevice by remember { mutableStateOf<CastBridge.Device?>(null) }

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

    // 单击播放区显/隐操作区（默认显示）。不做定时自动隐藏：若解析站把 video 放在跨域
    // iframe 内导致点击手势收不到，操作区也不会被隐藏卡住、按钮始终可点。
    var controlsVisible by remember { mutableStateOf(true) }

    // 解析页点击手势 JS 桥：单击只切换原生操作区；全屏由播放器自身按钮负责。
    val gestureHandler = remember {
        object {
            var onSingle: () -> Unit = {}
            var onDouble: () -> Unit = {}
        }
    }
    gestureHandler.onSingle = { controlsVisible = !controlsVisible }
    gestureHandler.onDouble = { }

    val currentApi = parsers.getOrNull(apiIndex.coerceIn(0, (parsers.size - 1).coerceAtLeast(0)))
        ?: ParserApi("解析线路", "")
    val playerUrl = currentApi.fullUrl(sourceUrl)

    // This is only used for a video-control fullscreen request. It does not expose
    // the parser page as a separate full-screen web page.
    var fullscreenContainer by remember { mutableStateOf<FrameLayout?>(null) }
    var savedOrientation by remember { mutableStateOf<Int?>(null) }
    val latestSourceUrl by rememberUpdatedState(sourceUrl)

    val webView = remember(context) {
        createEmbeddedWebView(
            context = context,
            getSourceUrl = { latestSourceUrl },
            onState = { isLoading, errMsg ->
                loading = isLoading
                error = errMsg
            },
            onShowFullscreen = { view ->
                if (activity == null || view == null || fullscreenContainer != null) {
                    false
                } else {
                    val decor = activity.window.decorView as? ViewGroup
                    if (decor == null) {
                        false
                    } else {
                        val container = FrameLayout(activity).apply {
                            setBackgroundColor(android.graphics.Color.BLACK)
                            layoutParams = ViewGroup.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.MATCH_PARENT,
                            )
                            addView(view)
                        }
                        decor.addView(container)
                        fullscreenContainer = container
                        savedOrientation = activity.requestedOrientation
                        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                        applyImmersive(activity, true)
                        true
                    }
                }
            },
            onHideFullscreen = {
                val decor = activity?.window?.decorView as? ViewGroup
                fullscreenContainer?.let { decor?.removeView(it) }
                fullscreenContainer = null
                savedOrientation?.let { activity?.requestedOrientation = it }
                savedOrientation = null
                activity?.let { applyImmersive(it, false) }
            },
            // 把"跳片头"和"默认倍速"通过 JS 注入到解析站。
            // 解析站绝大多数是 iframe 嵌的 video 元素，注入 JS 后等 video 元数据就绪 → seek + setRate。
            getSkipIntroSeconds = {
                com.yunqi.video.app.native.data.Prefs.get(context).skipIntroSeconds
            },
            getPlaybackRate = {
                com.yunqi.video.app.native.data.Prefs.get(context).preferredPlaybackRate
            },
        )
    }

    // 注册点击手势 JS 桥（单击切换操作区，双击进全屏播放器）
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

    // 切换 url 时只 loadUrl，不重建 WebView
    LaunchedEffect(playerUrl) {
        if (playerUrl.isNotBlank()) {
            loading = true
            error = null
            webView.loadUrl(playerUrl)
        }
    }

    // Keep the embedded player in its portrait card; gestures only toggle native controls.
    LaunchedEffect(loading) {
        if (!loading) webView.evaluateJavascript(buildGestureJs(), null)
    }

    Box(modifier.background(Color.Black)) {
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
                }
            }
        )

        // 右上角小操作区：切线路 / 全屏 / 投屏 / 刷新（单击播放区可显/隐）
        if (controlsVisible) {
        Row(
            Modifier
                .align(Alignment.TopEnd)
                .padding(top = 2.dp, end = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(0.dp)
        ) {
            if (parsers.size > 1) {
                IconButton(onClick = { pickerOpen = true }) {
                    Icon(Icons.Outlined.SwapHoriz, contentDescription = "切换线路", tint = Color.White)
                }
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
                Icon(Icons.Outlined.Cast, contentDescription = "投屏", tint = Color.White)
            }
            IconButton(onClick = {
                error = null
                loading = true
                webView.reload()
            }) {
                Icon(Icons.Outlined.Refresh, contentDescription = "刷新", tint = Color.White)
            }
        }
        }

        if (loading && error == null) {
            Box(Modifier.align(Alignment.Center)) {
                CircularProgressIndicator(color = MaterialTheme.colorScheme.primary, strokeWidth = 2.dp)
            }
        }
        if (error != null) {
            Box(
                Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.55f)),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text("播放失败", color = Color.White, style = MaterialTheme.typography.titleMedium)
                    Text(error ?: "", color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.bodySmall)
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
                    }
                }
            }
        }
    }

    // 解析线路弹窗：只显示线路名字，不暴露 URL
    if (pickerOpen) {
        AlertDialog(
            onDismissRequest = { pickerOpen = false },
            title = { Text("切换解析线路") },
            text = {
                Column {
                    parsers.forEachIndexed { index, p ->
                        Row(
                            Modifier
                                .fillMaxWidth()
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
                            Text(
                                p.name.ifBlank { "线路 ${index + 1}" },
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { pickerOpen = false }) { Text("关闭") } }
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
                                            castStatus = "正在投屏到 ${d.name}…"
                                            scope.launch {
                                                castPreparing = true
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
                                                val r = withContext(Dispatchers.IO) {
                                                    castBridge.cast(
                                                        deviceId = d.id,
                                                        mediaUrl = mediaUrl,
                                                        title = title.ifBlank { "云栖Video" },
                                                        mimeType = com.yunqi.video.app.native.parser.MediaUrlCache.mimeType(mediaUrl),
                                                        headers = headers,
                                                    )
                                                }
                                                activeCastDevice = if (r.isSuccess) d else null
                                                castStatus = if (r.isSuccess) "已开始投屏，可在电视上看到画面"
                                                else (r.exceptionOrNull()?.message ?: "投屏失败")
                                                castPreparing = false
                                                viewModel.reportActivity(if (r.isSuccess) "CAST_VIDEO" else "CAST_ERROR")
                                            }
                                        }
                                        .padding(horizontal = 8.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Icon(Icons.Outlined.Cast, null, tint = MaterialTheme.colorScheme.primary)
                                    Spacer(Modifier.size(8.dp))
                                    Column(Modifier) {
                                        Text(d.name, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 1)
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

    // 离开详情页（如进入全屏 WebPlayerScreen）时暂停内联 WebView，避免后台继续出声造成双声道。
    // 用页面 lifecycle 判断而非 Activity，PiP 时本 composable 仍 RESUMED，不受影响。
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE -> {
                    val inPip = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && activity?.isInPictureInPictureMode == true
                    if (!inPip) webView.onPause()
                }
                Lifecycle.Event.ON_RESUME -> webView.onResume()
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    DisposableEffect(Unit) {
        // 详情页包含完整的选集和收藏界面，不能把整个页面压进 16:9 PiP。
        // PiP 只在专门的全屏播放页按用户设置开启。
        val mainActivity = activity as? com.yunqi.video.app.native.NativeMainActivity
        val previousPipAllowed = mainActivity?.pipAllowed
        mainActivity?.pipAllowed = false
        onDispose {
            // 还原 PiP 允许标志
            if (previousPipAllowed != null) mainActivity.pipAllowed = previousPipAllowed
            fullscreenContainer?.let { container ->
                (activity?.window?.decorView as? ViewGroup)?.removeView(container)
            }
            savedOrientation?.let { activity?.requestedOrientation = it }
            activity?.let { applyImmersive(it, false) }
            runCatching {
                (webView.parent as? ViewGroup)?.removeView(webView)
                webView.stopLoading()
                webView.loadUrl("about:blank")
                webView.destroy()
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
private fun createEmbeddedWebView(
    context: Context,
    getSourceUrl: () -> String,
    onState: (loading: Boolean, error: String?) -> Unit,
    onShowFullscreen: (View?) -> Boolean,
    onHideFullscreen: () -> Unit,
    getSkipIntroSeconds: () -> Int = { 0 },
    getPlaybackRate: () -> Float = { 1.0f },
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

    webView.webChromeClient = object : WebChromeClient() {
        private var customCallback: CustomViewCallback? = null
        override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
            if (customCallback != null || !onShowFullscreen(view)) {
                callback?.onCustomViewHidden()
                return
            }
            customCallback = callback
        }

        override fun onHideCustomView() {
            onHideFullscreen()
            customCallback?.onCustomViewHidden()
            customCallback = null
        }
    }
    webView.webViewClient = object : WebViewClient() {
        override fun shouldInterceptRequest(
            view: WebView?,
            request: android.webkit.WebResourceRequest?
        ): android.webkit.WebResourceResponse? {
            // 嗅到的真实媒体 URL 写入全局缓存，下载时直接用，跳过二次嗅探。
            // 提前用 MediaUrlCache.isMediaUrl 过滤,避免每个 css/js/png 都触发一次锁 + LRU 整理
            val u = request?.url?.toString().orEmpty()
            if (u.isNotEmpty() && com.yunqi.video.app.native.parser.MediaUrlCache.isMediaUrl(u)) {
                com.yunqi.video.app.native.parser.MediaUrlCache.put(getSourceUrl(), u)
            }
            return null
        }
        override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
            onState(true, null)
        }
        override fun onPageFinished(view: WebView?, url: String?) {
            onState(false, null)
            // 解析站加载完成后，注入 JS：等 <video> 元素出现 + 元数据就绪后跳片头并设置倍速。
            val skip = getSkipIntroSeconds()
            val rate = getPlaybackRate()
            if (skip <= 0 && rate == 1.0f) return
            val js = buildPlayerControlJs(skip, rate)
            view?.evaluateJavascript(js, null)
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
 * 解析站绝大部分用 iframe + video。这段 JS 注入到顶层 + iframe（同源失败时静默跳过），
 * 监听 video 元素：
 *  - 元数据 ready 后 seek 到 [skipSeconds]（避免片头）
 *  - 把 playbackRate 强制为 [rate]
 *  - 解析站后续切集会触发 loadedmetadata 事件，能继续生效
 */
private fun buildPlayerControlJs(skipSeconds: Int, rate: Float): String {
    val skipExpr = skipSeconds.toString()
    val rateExpr = "%.2f".format(rate)
    return """
        (function() {
            try {
                var SKIP = $skipExpr;
                var RATE = $rateExpr;
                var YUNQI_FLAG = '__yunqi_player_hooked__';
                function attach(v) {
                    if (!v || v[YUNQI_FLAG]) return;
                    v[YUNQI_FLAG] = true;
                    function apply() {
                        try { if (RATE && RATE !== 1) v.playbackRate = RATE; } catch (e) {}
                        try {
                            if (SKIP > 0 && isFinite(v.duration) && v.currentTime < SKIP) {
                                v.currentTime = Math.min(SKIP, Math.max(0, (v.duration || SKIP) - 1));
                            }
                        } catch (e) {}
                    }
                    if (v.readyState >= 1) apply();
                    v.addEventListener('loadedmetadata', apply, false);
                    v.addEventListener('play', function() { try { if (RATE && RATE !== 1) v.playbackRate = RATE; } catch(e){} }, false);
                }
                function scan(doc) {
                    if (!doc) return;
                    try {
                        var vs = doc.getElementsByTagName('video');
                        for (var i = 0; i < vs.length; i++) attach(vs[i]);
                        var ifs = doc.getElementsByTagName('iframe');
                        for (var j = 0; j < ifs.length; j++) {
                            try { scan(ifs[j].contentDocument); } catch (e) {}
                        }
                    } catch (e) {}
                }
                scan(document);
                // 解析站 JS 异步插入 video，再扫几次
                var tries = 0;
                var t = setInterval(function() {
                    tries++;
                    scan(document);
                    if (tries >= 12) clearInterval(t);
                }, 600);
            } catch (e) {}
        })();
    """.trimIndent()
}

private fun applyImmersive(activity: Activity, on: Boolean) {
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
