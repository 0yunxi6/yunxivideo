package com.yunqi.video.app.native.ui.history

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.yunqi.video.app.native.data.HistoryItem
import com.yunqi.video.app.native.ui.AppViewModel
import com.yunqi.video.app.native.ui.components.DangerTextButton
import com.yunqi.video.app.native.ui.components.EmptyState
import com.yunqi.video.app.native.util.TitleSanitizer

/**
 * 历史 Tab：所有播放记录的完整列表（首页只放最近 8 条）。
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HistoryScreen(
    viewModel: AppViewModel,
    onPlay: (HistoryItem) -> Unit
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val rows = state.history
    var pendingDelete by remember { mutableStateOf<HistoryItem?>(null) }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f)) {
                Text("观看历史", style = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Bold), color = MaterialTheme.colorScheme.onBackground)
                Spacer(Modifier.height(4.dp))
                Text(
                    if (rows.isEmpty()) "去搜索一个视频开始观看" else "${rows.size} 条记录 · 长按删除单条",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            if (rows.isNotEmpty()) DangerTextButton("清空", onClick = { viewModel.clearHistory() })
        }
        if (rows.isEmpty()) {
            EmptyState("还没有播放记录", "搜索或粘贴视频链接开始观看")
            return@Column
        }
        LazyColumn(
            Modifier
                .fillMaxSize()
                .nestedScroll(com.yunqi.video.app.native.ui.rememberHideTabBarOnScroll()),
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 4.dp)
        ) {
            // key 用 index + sourceUrl 复合,完全杜绝重复 key 崩溃
            // 即使 history 列表里有同 sourceUrl 的脏数据(理论上 ViewModel 已去重,这里再兜一道),也不会让 LazyColumn 崩
            itemsIndexed(rows, key = { idx, item ->
                "$idx#${item.sourceUrl.ifBlank { item.id }}"
            }) { _, item ->
                HistoryRow(
                    item = item,
                    viewModel = viewModel,
                    onClick = { onPlay(item) },
                    onLongClick = { pendingDelete = item }
                )
                Spacer(Modifier.height(10.dp))
            }
        }
    }

    val target = pendingDelete
    if (target != null) {
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { pendingDelete = null },
            title = { Text("从历史移除") },
            text = {
                Text("移除「${TitleSanitizer.clean(target.seriesTitle.ifBlank { target.title }).ifBlank { target.title }}」？只移除这一条，不影响收藏。")
            },
            confirmButton = {
                androidx.compose.material3.TextButton(onClick = {
                    viewModel.removeHistoryItem(target.sourceUrl)
                    pendingDelete = null
                }) { Text("移除") }
            },
            dismissButton = {
                androidx.compose.material3.TextButton(onClick = { pendingDelete = null }) { Text("取消") }
            }
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun HistoryRow(
    item: HistoryItem,
    viewModel: AppViewModel,
    onClick: () -> Unit,
    onLongClick: () -> Unit = {}
) {
    val progress = if (item.durationSeconds > 0) item.positionSeconds.toFloat() / item.durationSeconds else 0f
    val cleanTitle = remember(item.seriesTitle, item.title) {
        TitleSanitizer.clean(item.seriesTitle.ifBlank { item.title })
            .ifBlank { item.episode.ifBlank { "未命名" } }
    }
    val cover = remember(item.cover, cleanTitle) {
        item.cover.ifBlank { viewModel.lookupCoverByTitle(cleanTitle) }
    }
    val platformLabel = remember(item.platform) {
        when (item.platform.lowercase()) {
            "tencent" -> "腾讯视频"
            "bilibili" -> "哔哩哔哩"
            "iqiyi" -> "爱奇艺"
            "youku" -> "优酷"
            "mgtv" -> "芒果TV"
            "" -> ""
            else -> item.platform
        }
    }
    val timeText = remember(item.positionSeconds, item.durationSeconds) {
        formatHistoryTime(item.positionSeconds, item.durationSeconds)
    }
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surface)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .padding(10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.size(112.dp, 64.dp).clip(RoundedCornerShape(8.dp)).background(MaterialTheme.colorScheme.surfaceVariant)) {
            if (cover.isNotBlank()) {
                AsyncImage(
                    model = cover,
                    contentDescription = cleanTitle,
                    modifier = Modifier.fillMaxSize(),
                    contentScale = androidx.compose.ui.layout.ContentScale.Crop
                )
            }
            if (progress > 0) {
                Box(
                    Modifier
                        .fillMaxWidth(progress.coerceIn(0f, 1f))
                        .height(2.dp)
                        .background(MaterialTheme.colorScheme.primary)
                        .align(Alignment.BottomStart)
                )
            }
        }
        Spacer(Modifier.size(12.dp))
        Column(Modifier.weight(1f)) {
            Text(
                cleanTitle,
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Spacer(Modifier.height(4.dp))
            // 第 2 行：集数 + 平台
            val line2 = listOfNotNull(
                item.episode.ifBlank { null },
                platformLabel.ifBlank { null }
            ).joinToString(" · ")
            if (line2.isNotBlank()) {
                Text(
                    line2,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(Modifier.height(2.dp))
            }
            // 第 3 行：进度时长（已看 12:34 / 45:00 · 27%）
            if (timeText.isNotBlank()) {
                Text(
                    timeText,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary
                )
            }
        }
    }
}

/** 格式化观看时长：positionSeconds=12:34 / durationSeconds=45:00（百分比，未播完才显示）。 */
private fun formatHistoryTime(position: Int, duration: Int): String {
    if (position <= 0 && duration <= 0) return ""
    fun fmt(s: Int): String {
        if (s <= 0) return "0:00"
        val h = s / 3600
        val m = (s % 3600) / 60
        val sec = s % 60
        return if (h > 0) "%d:%02d:%02d".format(h, m, sec)
        else "%d:%02d".format(m, sec)
    }
    if (duration <= 0) return "已看 ${fmt(position)}"
    val pct = (position.toFloat() / duration * 100).toInt().coerceIn(0, 100)
    return "已看 ${fmt(position)} / ${fmt(duration)} · $pct%"
}
