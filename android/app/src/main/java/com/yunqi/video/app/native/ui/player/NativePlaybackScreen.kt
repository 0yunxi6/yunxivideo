package com.yunqi.video.app.native.ui.player

import android.app.Activity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yunqi.video.app.native.data.Episode
import com.yunqi.video.app.native.parser.MediaCandidate
import com.yunqi.video.app.native.parser.MediaUrlCache
import com.yunqi.video.app.native.parser.ParserPlaybackPolicy
import com.yunqi.video.app.native.ui.AppViewModel
import kotlinx.coroutines.CancellationException

/**
 * Parser-first Android playback route.
 *
 * The official page is only ever passed to the configured default-A parser. ExoPlayer receives
 * the parsed media candidate; the existing WebView player is retained solely as a parser-backed
 * compatibility mode when sniffing or native decoding is unsupported.
 */
@Composable
fun NativePlaybackScreen(
    sourceUrl: String,
    title: String,
    platform: String,
    seriesTitle: String,
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onPickEpisode: (Episode) -> Unit,
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val state by viewModel.state.collectAsStateWithLifecycle()
    val defaultParser = remember(state.settings.parserApis) {
        ParserPlaybackPolicy.selectDefaultA(state.settings.parserApis)
    }
    var attempt by remember(sourceUrl) { mutableIntStateOf(0) }
    var candidate by remember(sourceUrl) { mutableStateOf<MediaCandidate?>(null) }
    var webFallbackReason by remember(sourceUrl) { mutableStateOf<String?>(null) }
    var fatalError by remember(sourceUrl) { mutableStateOf<String?>(null) }
    var parserRetryUsed by remember(sourceUrl) { mutableStateOf(false) }

    val parserKey = defaultParser?.let { "${it.id}|${it.url}|${it.name}" }.orEmpty()
    val retryParserOrFallback: (String) -> Unit = { reason ->
        if (!parserRetryUsed) {
            parserRetryUsed = true
            candidate = null
            webFallbackReason = null
            fatalError = null
            MediaUrlCache.remove(sourceUrl)
            attempt += 1
        } else {
            webFallbackReason = reason
        }
    }
    LaunchedEffect(sourceUrl, parserKey, attempt) {
        candidate = null
        webFallbackReason = null
        fatalError = null
        if (sourceUrl.isBlank()) {
            fatalError = "官方页面地址为空"
            return@LaunchedEffect
        }
        if (defaultParser == null) {
            if (!state.loading) fatalError = "默认A解析线路暂不可用"
            return@LaunchedEffect
        }
        if (activity == null) {
            fatalError = "当前页面无法启动解析器"
            return@LaunchedEffect
        }

        runCatching {
            viewModel.sniffCandidate(activity, sourceUrl, listOf(defaultParser), timeoutMs = 30_000L)
        }.onSuccess { parsed ->
            MediaUrlCache.put(sourceUrl, parsed.url)
            candidate = parsed
        }.onFailure { error ->
            if (error is CancellationException) throw error
            // This remains parser-backed: WebPlayerScreen loads default-A.fullUrl(sourceUrl).
            retryParserOrFallback(error.message ?: "原生解析接管失败")
        }
    }

    when {
        webFallbackReason != null && defaultParser != null -> {
            WebPlayerScreen(
                sourceUrl = sourceUrl,
                title = title,
                platform = platform,
                seriesTitle = seriesTitle,
                initialApiIndex = 0,
                viewModel = viewModel,
                onBack = onBack,
                onPickEpisode = onPickEpisode,
            )
        }

        candidate != null -> {
            PlayerScreen(
                candidate = candidate!!,
                title = title,
                sourceUrl = sourceUrl,
                platform = platform,
                viewModel = viewModel,
                onBack = onBack,
                onUseWebFallback = { reason ->
                    if (candidate != null) retryParserOrFallback(reason)
                },
            )
        }

        fatalError != null -> {
            ParserStatus(
                message = fatalError!!,
                isError = true,
                onRetry = {
                    parserRetryUsed = false
                    attempt += 1
                },
                onBack = onBack,
            )
        }

        else -> ParserStatus(message = "默认A正在解析最高画质…")
    }
}

@Composable
private fun ParserStatus(
    message: String,
    isError: Boolean = false,
    onRetry: (() -> Unit)? = null,
    onBack: (() -> Unit)? = null,
) {
    Box(
        Modifier.fillMaxSize().background(Color.Black).padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (!isError) {
                CircularProgressIndicator(strokeWidth = 2.dp)
                Spacer(Modifier.height(4.dp))
            }
            Text(
                message,
                color = if (isError) MaterialTheme.colorScheme.error else Color.White.copy(alpha = 0.78f),
                style = MaterialTheme.typography.bodyMedium,
            )
            if (isError) {
                TextButton(onClick = { onRetry?.invoke() }) {
                    Icon(Icons.Outlined.Refresh, contentDescription = null)
                    Text("重试")
                }
                TextButton(onClick = { onBack?.invoke() }) { Text("返回") }
            }
        }
    }
}
