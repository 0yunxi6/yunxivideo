package com.yunqi.video.app.native.ui.player

import android.app.Activity
import android.app.PictureInPictureParams
import android.content.pm.ActivityInfo
import android.os.Build
import android.util.Rational
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Cast
import androidx.compose.material.icons.outlined.PictureInPicture
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.compose.ui.viewinterop.AndroidView
import com.yunqi.video.app.native.cast.CastBridge
import com.yunqi.video.app.native.data.HistoryItem
import com.yunqi.video.app.native.parser.MediaCandidate
import com.yunqi.video.app.native.player.PlayerHolder
import com.yunqi.video.app.native.ui.AppViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * 原生 ExoPlayer 播放页 + 集成 DLNA 投屏 + PiP 画中画。
 */
@Composable
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
fun PlayerScreen(
    candidate: MediaCandidate,
    title: String,
    sourceUrl: String,
    platform: String,
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onUseWebFallback: (reason: String) -> Unit,
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val scope = rememberCoroutineScope()

    DisposableEffect(activity) {
        val previous = activity?.requestedOrientation
        activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR
        // 沉浸式：进入播放隐藏状态栏 + 导航栏
        activity?.let { applyImmersive(it, true) }
        onDispose {
            if (previous != null) activity.requestedOrientation = previous
            activity?.let { applyImmersive(it, false) }
        }
    }

    val player = remember(candidate.url, candidate.playbackHeaders()) {
        PlayerHolder.create(context, candidate, title).apply {
            playWhenReady = true
            prepare()
        }
    }

    var errorMessage by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var nativeRetryUsed by remember(candidate.url) { mutableStateOf(false) }
    var castOpen by remember { mutableStateOf(false) }
    var castDevices by remember { mutableStateOf<List<CastBridge.Device>>(emptyList()) }
    var castScanning by remember { mutableStateOf(false) }
    var castStatus by remember { mutableStateOf<String?>(null) }
    val castBridge = remember { CastBridge(context) }

    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                loading = state == Player.STATE_BUFFERING
                if (state == Player.STATE_ENDED) {
                    viewModel.reportActivity("PLAY_VIDEO")
                    persistHistory(viewModel, title, sourceUrl, platform, player)
                }
            }
            override fun onPlayerError(error: PlaybackException) {
                viewModel.reportActivity("PLAY_ERROR")
                val reason = error.localizedMessage ?: "原生播放器无法播放该解析结果"
                if (!nativeRetryUsed) {
                    nativeRetryUsed = true
                    errorMessage = null
                    player.prepare()
                    player.play()
                } else {
                    errorMessage = reason
                    // Network, HTTP and DNS failures are 2000-range; parser/decoder failures are
                    // 3000/4000-range. Every terminal error uses the same default-A Web fallback.
                    onUseWebFallback(reason)
                }
            }
        }
        player.addListener(listener)
        onDispose {
            persistHistory(viewModel, title, sourceUrl, platform, player)
            player.removeListener(listener)
            player.release()
        }
    }

    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE -> {
                    val inPip = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && activity?.isInPictureInPictureMode == true
                    if (!inPip) player.pause()
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(player) {
        while (true) {
            delay(10_000)
            persistProgress(viewModel, sourceUrl, player)
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                PlayerView(ctx).apply {
                    this.player = player
                    useController = true
                    setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                    keepScreenOn = true
                    setBackgroundColor(android.graphics.Color.BLACK)
                }
            }
        )

        // 顶部 overlay
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, null, tint = Color.White)
            }
            Text(
                title.ifBlank { "正在播放" },
                color = Color.White,
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                modifier = Modifier.padding(horizontal = 4.dp)
            )
            Spacer(Modifier.weight(1f))
            IconButton(onClick = {
                castOpen = true
                if (!castScanning && castDevices.isEmpty()) {
                    castScanning = true
                    scope.launch {
                        val r = withContext(Dispatchers.IO) { castBridge.scan() }
                        castDevices = r.getOrDefault(emptyList())
                        castScanning = false
                    }
                }
            }) {
                Icon(Icons.Outlined.Cast, null, tint = Color.White)
            }
            IconButton(onClick = {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && activity != null) {
                    val params = PictureInPictureParams.Builder()
                        .setAspectRatio(Rational(16, 9))
                        .build()
                    activity.enterPictureInPictureMode(params)
                }
            }) {
                Icon(Icons.Outlined.PictureInPicture, null, tint = Color.White)
            }
            IconButton(onClick = {
                player.seekTo(0)
                player.prepare()
                player.play()
                errorMessage = null
            }) {
                Icon(Icons.Outlined.Refresh, null, tint = Color.White)
            }
        }

        if (loading && errorMessage == null) {
            Box(Modifier.align(Alignment.Center)) {
                CircularProgressIndicator(color = MaterialTheme.colorScheme.primary, strokeWidth = 2.dp)
            }
        }

        if (errorMessage != null) {
            Box(
                Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.6f)),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text("播放失败", color = Color.White, style = MaterialTheme.typography.titleLarge)
                    Text(errorMessage ?: "", color = Color.White.copy(alpha = 0.7f), style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(onClick = {
                            errorMessage = null
                            nativeRetryUsed = false
                            player.prepare()
                            player.play()
                        }) { Text("重试", color = Color.White) }
                        TextButton(onClick = {
                            onUseWebFallback(errorMessage ?: "原生播放器无法播放该解析结果")
                        }) { Text("兼容播放", color = Color.White) }
                        TextButton(onClick = onBack) { Text("返回", color = Color.White) }
                    }
                }
            }
        }
    }

    if (castOpen) {
        CastDialog(
            scanning = castScanning,
            devices = castDevices,
            status = castStatus,
            onRescan = {
                castScanning = true
                castDevices = emptyList()
                scope.launch {
                    val r = withContext(Dispatchers.IO) { castBridge.scan() }
                    castDevices = r.getOrDefault(emptyList())
                    castScanning = false
                }
            },
            onDismiss = { castOpen = false; castStatus = null },
            onPick = { device ->
                castStatus = "正在投屏到 ${device.name}…"
                scope.launch {
                    val r = withContext(Dispatchers.IO) {
                        castBridge.cast(
                            deviceId = device.id,
                            mediaUrl = candidate.url,
                            title = title.ifBlank { "云栖Video" },
                            mimeType = candidate.mimeType.ifBlank { guessMime(candidate.url) },
                            headers = candidate.playbackHeaders()
                        )
                    }
                    castStatus = if (r.isSuccess) "已开始投屏，可在电视上看到画面" else (r.exceptionOrNull()?.message ?: "投屏失败")
                    if (r.isSuccess) {
                        viewModel.reportActivity("CAST_VIDEO")
                        player.pause()
                    } else {
                        viewModel.reportActivity("CAST_ERROR")
                    }
                }
            }
        )
    }
}

@Composable
private fun CastDialog(
    scanning: Boolean,
    devices: List<CastBridge.Device>,
    status: String?,
    onRescan: () -> Unit,
    onDismiss: () -> Unit,
    onPick: (CastBridge.Device) -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton(onClick = onDismiss) { Text("关闭") } },
        dismissButton = { TextButton(onClick = onRescan) { Text(if (scanning) "扫描中…" else "重新扫描") } },
        title = { Text("投屏到设备") },
        text = {
            Column(Modifier.fillMaxWidth()) {
                if (scanning && devices.isEmpty()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("正在扫描同一 Wi-Fi 下的电视…", style = MaterialTheme.typography.bodySmall)
                    }
                } else if (devices.isEmpty()) {
                    Text("没有找到可投屏的设备。请确认电视已开启且在同一 Wi-Fi。", style = MaterialTheme.typography.bodySmall)
                } else {
                    LazyColumn(Modifier.fillMaxWidth().heightIn(min = 60.dp, max = 280.dp)) {
                        items(devices) { d ->
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable { onPick(d) }
                                    .padding(horizontal = 8.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(Icons.Outlined.Cast, null, tint = MaterialTheme.colorScheme.primary)
                                Spacer(Modifier.width(8.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(d.name, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 1)
                                    Text(d.location, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                                }
                            }
                        }
                    }
                }
                if (status != null) {
                    Spacer(Modifier.height(10.dp))
                    Text(status, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                }
            }
        }
    )
}

@Composable
private fun rowSpacer() {}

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

private fun guessMime(url: String): String {
    val lower = url.lowercase().substringBefore('?')
    return when {
        lower.endsWith(".m3u8") || lower.endsWith(".m3u") -> "application/vnd.apple.mpegurl"
        lower.endsWith(".mpd") -> "application/dash+xml"
        lower.endsWith(".mp4") -> "video/mp4"
        else -> "video/mp4"
    }
}

private fun persistHistory(viewModel: AppViewModel, title: String, sourceUrl: String, platform: String, player: ExoPlayer) {
    if (sourceUrl.isBlank()) return
    val position = (player.currentPosition / 1000).toInt().coerceAtLeast(0)
    val duration = ((player.duration.takeIf { it > 0 } ?: 0) / 1000).toInt().coerceAtLeast(0)
    viewModel.savePlayback(
        HistoryItem(
            id = "",
            title = title,
            seriesTitle = title,
            episode = "",
            sourceUrl = sourceUrl,
            platform = platform,
            cover = "",
            playCount = 1,
            time = System.currentTimeMillis(),
            positionSeconds = position,
            durationSeconds = duration
        )
    )
}

private fun persistProgress(viewModel: AppViewModel, sourceUrl: String, player: ExoPlayer) {
    if (sourceUrl.isBlank()) return
    val position = (player.currentPosition / 1000).toInt().coerceAtLeast(0)
    val duration = ((player.duration.takeIf { it > 0 } ?: 0) / 1000).toInt().coerceAtLeast(0)
    if (position > 0 && duration > 0) viewModel.saveProgress(sourceUrl, position, duration)
}
