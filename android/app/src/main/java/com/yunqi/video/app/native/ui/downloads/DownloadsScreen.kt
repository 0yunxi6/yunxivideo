package com.yunqi.video.app.native.ui.downloads

import android.content.Intent
import android.net.Uri
import android.webkit.MimeTypeMap
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.CloudDownload
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import androidx.core.content.FileProvider
import coil.compose.AsyncImage
import com.yunqi.video.app.BuildConfig
import com.yunqi.video.app.native.data.DownloadStatus
import com.yunqi.video.app.native.data.DownloadTask
import com.yunqi.video.app.native.download.VideoDownloader
import com.yunqi.video.app.native.ui.AppViewModel
import java.io.File

/**
 * 下载列表页：
 *  - 顶部统计卡（进行中数 / 已完成数 / 总占用）
 *  - 进行中：大卡片 + 实时进度条 + 暂停/继续 + 更多菜单（取消）
 *  - 已完成：大卡片 + 点击播放 + 更多菜单（删除）
 */
@androidx.compose.material3.ExperimentalMaterial3Api
@Composable
fun DownloadsScreen(
    viewModel: AppViewModel,
    onBack: () -> Unit
) {
    val context = LocalContext.current
    val activity = context as? android.app.Activity
    val tasks by VideoDownloader.tasksFlow.collectAsState()
    val state by viewModel.state.collectAsState()

    val active = tasks.filter { it.status != DownloadStatus.DONE }
        .sortedByDescending { it.createdAt }
    val finished = tasks.filter { it.status == DownloadStatus.DONE }
        .sortedByDescending { it.finishedAt.takeIf { t -> t > 0 } ?: it.createdAt }

    var pendingDelete by remember { mutableStateOf<DownloadTask?>(null) }
    var clearAllOpen by remember { mutableStateOf(false) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("我的下载", fontWeight = FontWeight.SemiBold) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, "返回")
                    }
                },
                actions = {
                    if (finished.isNotEmpty()) {
                        TextButton(onClick = { clearAllOpen = true }) {
                            Text(
                                "清空已完成",
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.labelMedium
                            )
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background
                )
            )
        },
        containerColor = MaterialTheme.colorScheme.background
    ) { padding ->
        if (tasks.isEmpty()) {
            EmptyState(Modifier.fillMaxSize().padding(padding))
            return@Scaffold
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item("stats") {
                StatsCard(activeCount = active.size, finishedCount = finished.size, totalBytes = finished.sumOf { it.totalBytes })
            }

            if (active.isNotEmpty()) {
                item("active-header") { SectionLabel("进行中 · ${active.size}") }
                items(active, key = { it.id }) { task ->
                    DownloadCard(
                        task = task,
                        onClickCard = {
                            // 进行中状态下点卡片不做事；失败/暂停状态点卡片重试
                            if (activity != null && (task.status == DownloadStatus.FAILED ||
                                        task.status == DownloadStatus.PAUSED)) {
                                VideoDownloader.retry(activity, task.id, state.settings.parserApis)
                            }
                        },
                        onPauseResume = {
                            if (activity == null) return@DownloadCard
                            when (task.status) {
                                DownloadStatus.DOWNLOADING, DownloadStatus.SNIFFING ->
                                    VideoDownloader.pause(context, task.id)
                                DownloadStatus.PAUSED, DownloadStatus.FAILED ->
                                    VideoDownloader.retry(activity, task.id, state.settings.parserApis)
                                else -> Unit
                            }
                        },
                        onRemove = { pendingDelete = task }
                    )
                }
            }
            if (finished.isNotEmpty()) {
                item("done-header") { SectionLabel("已完成 · ${finished.size}") }
                items(finished, key = { it.id }) { task ->
                    DownloadCard(
                        task = task,
                        onClickCard = { openLocalFile(context, task) },
                        onPauseResume = null,
                        onRemove = { pendingDelete = task }
                    )
                }
            }
            item("bottom-spacer") { Spacer(Modifier.height(20.dp)) }
        }
    }

    pendingDelete?.let { t ->
        AlertDialog(
            onDismissRequest = { pendingDelete = null },
            title = { Text("删除这条下载？") },
            text = {
                Text(
                    "「${t.displayName}」将从下载列表移除，本地视频文件也会一同删除。",
                    style = MaterialTheme.typography.bodyMedium
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    VideoDownloader.remove(context, t.id)
                    pendingDelete = null
                }) {
                    Text("删除", color = MaterialTheme.colorScheme.error, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDelete = null }) { Text("取消") }
            }
        )
    }

    if (clearAllOpen) {
        AlertDialog(
            onDismissRequest = { clearAllOpen = false },
            title = { Text("清空已完成？") },
            text = { Text("将删除全部 ${finished.size} 条已完成下载及对应的本地文件，此操作不可撤销。") },
            confirmButton = {
                TextButton(onClick = {
                    finished.forEach { VideoDownloader.remove(context, it.id) }
                    clearAllOpen = false
                }) {
                    Text("全部清空", color = MaterialTheme.colorScheme.error, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { clearAllOpen = false }) { Text("取消") }
            }
        )
    }
}

@Composable
private fun EmptyState(modifier: Modifier = Modifier) {
    Box(modifier, contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Box(
                Modifier
                    .size(72.dp)
                    .clip(RoundedCornerShape(20.dp))
                    .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.10f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    Icons.Outlined.CloudDownload,
                    null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(36.dp)
                )
            }
            Spacer(Modifier.height(16.dp))
            Text(
                "还没有下载任务",
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
                fontWeight = FontWeight.SemiBold
            )
            Spacer(Modifier.height(6.dp))
            Text(
                "在播放页点「下载本集」即可加入下载",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun StatsCard(activeCount: Int, finishedCount: Int, totalBytes: Long) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f))
            .padding(horizontal = 18.dp, vertical = 16.dp)
    ) {
        StatColumn("进行中", "$activeCount", Modifier.weight(1f), accent = activeCount > 0)
        StatDivider()
        StatColumn("已完成", "$finishedCount", Modifier.weight(1f))
        StatDivider()
        StatColumn("占用空间", formatBytes(totalBytes), Modifier.weight(1f))
    }
}

@Composable
private fun StatColumn(label: String, value: String, modifier: Modifier = Modifier, accent: Boolean = false) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(
            value,
            style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold),
            color = if (accent) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface
        )
        Spacer(Modifier.height(2.dp))
        Text(
            label,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@Composable
private fun StatDivider() {
    Box(
        Modifier
            .width(1.dp)
            .height(36.dp)
            .background(MaterialTheme.colorScheme.outline.copy(alpha = 0.2f))
    )
}

@Composable
private fun SectionLabel(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
        color = MaterialTheme.colorScheme.onSurface,
        modifier = Modifier.padding(start = 4.dp, top = 4.dp, bottom = 2.dp)
    )
}

@Composable
private fun DownloadCard(
    task: DownloadTask,
    onClickCard: () -> Unit,
    onPauseResume: (() -> Unit)?,
    onRemove: () -> Unit
) {
    val isActive = task.status != DownloadStatus.DONE
    var menuOpen by remember { mutableStateOf(false) }

    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surface)
            .clickable { onClickCard() }
            .padding(12.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            // 大封面 16:9
            Box(
                Modifier
                    .width(108.dp)
                    .aspectRatio(16f / 9f)
                    .clip(RoundedCornerShape(8.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)),
                contentAlignment = Alignment.Center
            ) {
                if (task.cover.isNotBlank()) {
                    AsyncImage(
                        model = task.cover,
                        contentDescription = null,
                        modifier = Modifier.fillMaxSize(),
                        contentScale = androidx.compose.ui.layout.ContentScale.Crop
                    )
                }
                if (task.status == DownloadStatus.DONE) {
                    // 已完成：暗色蒙层 + 居中播放图标
                    Box(
                        Modifier
                            .fillMaxSize()
                            .background(
                                Brush.verticalGradient(
                                    listOf(Color.Transparent, Color.Black.copy(alpha = 0.45f))
                                )
                            )
                    )
                    Icon(
                        Icons.Outlined.PlayCircle,
                        null,
                        tint = Color.White,
                        modifier = Modifier.size(36.dp)
                    )
                }
            }

            Spacer(Modifier.width(12.dp))

            Column(Modifier.weight(1f)) {
                Text(
                    task.displayName,
                    style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    statusText(task),
                    style = MaterialTheme.typography.bodySmall,
                    color = statusColor(task),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }

            Spacer(Modifier.width(4.dp))

            // 右侧操作：进行中显示暂停/继续，已完成只显示更多
            Column(horizontalAlignment = Alignment.End) {
                if (onPauseResume != null && isActive) {
                    val isRunning = task.status == DownloadStatus.DOWNLOADING ||
                            task.status == DownloadStatus.SNIFFING
                    val isFailed = task.status == DownloadStatus.FAILED
                    IconButton(onClick = onPauseResume) {
                        Icon(
                            imageVector = when {
                                isRunning -> Icons.Outlined.Pause
                                isFailed -> Icons.Outlined.Refresh
                                else -> Icons.Outlined.PlayArrow
                            },
                            contentDescription = when {
                                isRunning -> "暂停"
                                isFailed -> "重试"
                                else -> "继续"
                            },
                            tint = MaterialTheme.colorScheme.primary
                        )
                    }
                }
                Box {
                    IconButton(onClick = { menuOpen = true }) {
                        Icon(
                            Icons.Outlined.MoreVert,
                            "更多",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    DropdownMenu(
                        expanded = menuOpen,
                        onDismissRequest = { menuOpen = false }
                    ) {
                        DropdownMenuItem(
                            text = { Text(if (isActive) "取消下载" else "删除") },
                            leadingIcon = {
                                Icon(
                                    Icons.Outlined.Delete,
                                    null,
                                    tint = MaterialTheme.colorScheme.error
                                )
                            },
                            onClick = {
                                menuOpen = false
                                onRemove()
                            }
                        )
                    }
                }
            }
        }

        // 进度区（仅活动任务）：进度条 + "百分比 · 速度 · 剩余时间" 三段真实数据
        if (isActive) {
            Spacer(Modifier.height(10.dp))
            if (task.percent > 0 && task.totalBytes > 0L) {
                LinearProgressIndicator(
                    progress = { task.percent / 100f },
                    modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)),
                    color = MaterialTheme.colorScheme.primary,
                    trackColor = MaterialTheme.colorScheme.surfaceVariant
                )
            } else if (task.status != DownloadStatus.PAUSED) {
                LinearProgressIndicator(
                    modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)),
                    color = MaterialTheme.colorScheme.primary,
                    trackColor = MaterialTheme.colorScheme.surfaceVariant
                )
            }

            if (task.status == DownloadStatus.DOWNLOADING && task.totalBytes > 0L) {
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.weight(1f))
                    if (task.speedBytesPerSec > 0L) {
                        Text(
                            "${formatBytes(task.speedBytesPerSec)}/s",
                            style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
                            color = MaterialTheme.colorScheme.primary
                        )
                        val remaining = etaSeconds(task)
                        if (remaining > 0) {
                            Text(
                                " · 剩 ${formatDuration(remaining)}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }
        }
    }
}

/** 估算剩余秒数。 */
private fun etaSeconds(task: DownloadTask): Long {
    val remaining = task.totalBytes - task.downloadedBytes
    if (remaining <= 0 || task.speedBytesPerSec <= 0) return 0
    return remaining / task.speedBytesPerSec
}

private fun formatDuration(seconds: Long): String {
    if (seconds < 60) return "${seconds}秒"
    val mins = seconds / 60
    if (mins < 60) {
        val secs = seconds % 60
        return if (secs > 0) "${mins}分${secs}秒" else "${mins}分钟"
    }
    val hours = mins / 60
    val mm = mins % 60
    return if (mm > 0) "${hours}小时${mm}分" else "${hours}小时"
}

private fun statusText(task: DownloadTask): String = when (task.status) {
    DownloadStatus.PENDING -> "排队中"
    DownloadStatus.SNIFFING -> "等待视频加载…可同时打开播放器加快"
    DownloadStatus.DOWNLOADING -> {
        when {
            // HEAD 还在探测每片真实大小，避免显示 0/0
            task.totalBytes <= 0L && task.downloadedBytes <= 0L -> "准备中…"
            task.totalBytes <= 0L -> "下载中 · ${formatBytes(task.downloadedBytes)}"
            else -> "下载中 · ${task.percent}%"
        }
    }
    DownloadStatus.PAUSED -> "已暂停 · 点继续按钮恢复"
    DownloadStatus.DONE -> "已下载 · ${formatBytes(task.totalBytes)} · 点击播放"
    DownloadStatus.FAILED -> "下载失败 · ${task.errorMessage}"
}

@Composable
private fun statusColor(task: DownloadTask): Color = when (task.status) {
    DownloadStatus.DOWNLOADING, DownloadStatus.SNIFFING -> MaterialTheme.colorScheme.primary
    DownloadStatus.FAILED -> MaterialTheme.colorScheme.error
    DownloadStatus.DONE -> MaterialTheme.colorScheme.onSurfaceVariant
    else -> MaterialTheme.colorScheme.onSurfaceVariant
}

private fun formatBytes(bytes: Long): String {
    if (bytes <= 0) return "0 B"
    val kb = bytes / 1024.0
    if (kb < 1024.0) return "%.0f KB".format(kb)
    val mb = kb / 1024.0
    if (mb < 1024.0) return "%.1f MB".format(mb)
    val gb = mb / 1024.0
    return "%.2f GB".format(gb)
}

/**
 * 已下载文件本地播放：
 *  - localFile 是 content:// URI（Android 10+ 公共 Movies 用 MediaStore）→ 直接给系统播放器
 *  - localFile 是文件路径（Android 9- 或私有目录）→ 走 FileProvider
 */
private fun openLocalFile(context: android.content.Context, task: DownloadTask) {
    val raw = task.localFile
    if (raw.isBlank()) {
        android.widget.Toast.makeText(context, "文件路径丢失", android.widget.Toast.LENGTH_SHORT).show()
        return
    }

    val (uri, mime) = if (raw.startsWith("content://")) {
        // 已经是 MediaStore content URI，直接用
        Uri.parse(raw) to "video/mp4"
    } else {
        // 文件路径：检查存在性，再走 FileProvider
        val file = File(raw)
        if (!file.exists()) {
            android.widget.Toast.makeText(context, "文件不存在，可能已被清理", android.widget.Toast.LENGTH_SHORT).show()
            return
        }
        val u = try {
            FileProvider.getUriForFile(
                context,
                "${BuildConfig.APPLICATION_ID}.fileprovider",
                file
            )
        } catch (e: Exception) {
            android.widget.Toast.makeText(context, "无法访问文件：${e.message}", android.widget.Toast.LENGTH_LONG).show()
            return
        }
        val m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "video/*"
        u to m
    }

    val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, mime)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    runCatching {
        context.startActivity(Intent.createChooser(intent, "选择播放器").apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        })
    }.onFailure {
        android.widget.Toast.makeText(context, "找不到可播放视频的应用：${it.message}", android.widget.Toast.LENGTH_LONG).show()
    }
}
