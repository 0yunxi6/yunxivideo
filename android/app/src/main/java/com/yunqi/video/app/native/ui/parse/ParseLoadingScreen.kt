package com.yunqi.video.app.native.ui.parse

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.yunqi.video.app.native.ui.AppViewModel
import com.yunqi.video.app.native.ui.components.PrimaryButton
import com.yunqi.video.app.native.ui.components.SubtleButton
import androidx.compose.ui.platform.LocalContext

@Composable
fun ParseLoadingScreen(
    target: String,
    title: String,
    viewModel: AppViewModel,
    onResolved: (mediaUrl: String, title: String, sourceUrl: String) -> Unit,
    onFail: (String) -> Unit
) {
    val context = LocalContext.current
    var stage by remember { mutableStateOf("正在解析视频地址…") }
    var failed by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableStateOf(0) }

    LaunchedEffect(target, attempt) {
        if (viewModel.parsers().isEmpty()) {
            failed = "暂无可用解析线路，请稍后再试"
            return@LaunchedEffect
        }
        val activity = context as? android.app.Activity
        if (activity == null) {
            failed = "无法访问 Activity（壳异常）"
            return@LaunchedEffect
        }
        stage = "正在尝试解析线路…"
        runCatching { viewModel.sniff(activity, target) }
            .onSuccess { url ->
                viewModel.reportActivity("FIND_VIDEO")
                onResolved(url, title.ifBlank { target }, target)
            }
            .onFailure { err ->
                failed = err.message ?: "解析失败"
                viewModel.reportActivity("PLAY_ERROR")
            }
    }

    Box(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
        contentAlignment = Alignment.Center
    ) {
        if (failed == null) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                CircularProgressIndicator(
                    color = MaterialTheme.colorScheme.primary,
                    strokeWidth = 2.dp,
                    modifier = Modifier.size(40.dp)
                )
                Spacer(Modifier.height(20.dp))
                Text(stage, style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(8.dp))
                Text(
                    target,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 32.dp)
                )
            }
        } else {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("解析失败", style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.error)
                Text(failed!!, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(20.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    PrimaryButton("返回", onClick = { onFail(failed!!) })
                    SubtleButton(text = "再试一次", onClick = {
                        failed = null
                        attempt += 1
                    })
                }
            }
        }
    }
}
