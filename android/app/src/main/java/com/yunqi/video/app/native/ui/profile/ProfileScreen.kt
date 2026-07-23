package com.yunqi.video.app.native.ui.profile

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.yunqi.video.app.BuildConfig
import com.yunqi.video.app.native.data.DownloadStatus
import com.yunqi.video.app.native.data.HistoryItem
import com.yunqi.video.app.native.data.QrLoginPayload
import com.yunqi.video.app.native.data.Repository
import com.yunqi.video.app.native.download.VideoDownloader
import com.yunqi.video.app.native.ui.AppViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

/**
 * "我的" tab。布局：
 *  - 顶部账户行（头像 + 用户名 + 角色 + 设置齿轮）
 *  - 继续观看卡（最近一条历史，带封面、进度、续看按钮）
 *  - 四宫格快捷入口（历史 / 收藏 / 下载 / 设置）
 *  - 工具区（检查更新 / 清除缓存）
 *  - 底部版本号
 *
 * 风格：深色克制，单色描边图标，无渐变无彩色色块。
 */
@Composable
fun ProfileScreen(
    viewModel: AppViewModel,
    onLogin: () -> Unit,
    onOpenHistory: () -> Unit,
    onOpenFavorites: () -> Unit,
    onOpenDownloads: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenFollows: () -> Unit,
    onContinueWatch: (HistoryItem) -> Unit
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val downloadTasks by VideoDownloader.tasksFlow.collectAsState()
    val downloadingCount = downloadTasks.count { it.status != DownloadStatus.DONE }
    val doneDownloadsCount = downloadTasks.count { it.status == DownloadStatus.DONE }
    val follows by com.yunqi.video.app.native.follow.FollowManager.followsFlow.collectAsState()
    val followsUpdatedCount = follows.count { it.hasUpdate }

    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val qrScanner = rememberLauncherForActivityResult(ScanContract()) { result ->
        val payload = QrLoginPayload.parse(result.contents)
        when {
            result.contents == null -> Unit
            payload == null -> viewModel.pushToast("这不是云栖登录二维码")
            else -> scope.launch {
                Repository.confirmQrLogin(payload.sessionId, payload.challenge)
                    .onSuccess { viewModel.pushToast("网页端已登录") }
                    .onFailure { viewModel.pushToast(it.message ?: "确认登录失败") }
            }
        }
    }

    var clearCacheOpen by remember { mutableStateOf(false) }
    var checkingUpdate by remember { mutableStateOf(false) }
    var updateInfo by remember { mutableStateOf<com.yunqi.video.app.native.data.AppUpdate?>(null) }
    var updateOpen by remember { mutableStateOf(false) }

    val resumeItem = state.history.firstOrNull { it.sourceUrl.isNotBlank() }

    LazyColumn(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .nestedScroll(com.yunqi.video.app.native.ui.rememberHideTabBarOnScroll())
    ) {
        item("header") {
            UserHeader(
                username = state.me?.username,
                role = state.me?.role,
                onLogin = onLogin,
                onSettings = onOpenSettings
            )
        }

        // 继续观看
        if (resumeItem != null) {
            item("resume-spacer") { Spacer(Modifier.height(4.dp)) }
            item("resume") {
                ResumeCard(item = resumeItem, onClick = { onContinueWatch(resumeItem) })
            }
        }

        item("quick-spacer") { Spacer(Modifier.height(16.dp)) }
        item("quick") {
            QuickGrid(
                historyCount = state.history.size,
                favoritesCount = state.favorites.size,
                downloadingCount = downloadingCount,
                doneDownloadsCount = doneDownloadsCount,
                followsCount = follows.size,
                followsUpdatedCount = followsUpdatedCount,
                onOpenHistory = onOpenHistory,
                onOpenFavorites = onOpenFavorites,
                onOpenDownloads = onOpenDownloads,
                onOpenFollows = onOpenFollows
            )
        }

        item("tools-spacer") { Spacer(Modifier.height(20.dp)) }
        item("tools-header") {
            Text(
                "工具",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(start = 24.dp, bottom = 8.dp)
            )
        }
        item("tool-update") {
            ToolRow(
                title = if (checkingUpdate) "正在检查更新…" else "检查更新",
                trailing = "v${BuildConfig.VERSION_NAME}",
                isFirst = true,
                onClick = {
                    if (checkingUpdate) return@ToolRow
                    checkingUpdate = true
                    viewModel.checkUpdate { upd ->
                        checkingUpdate = false
                        updateInfo = upd
                        updateOpen = true
                    }
                }
            )
        }
        item("tool-cache") {
            ToolRow(
                title = "清除缓存",
                trailing = "释放空间",
                onClick = { clearCacheOpen = true }
            )
        }
        if (state.me != null) {
            item("tool-qr-login") {
                ToolRow(
                    title = "扫码登录网页",
                    trailing = "扫一扫",
                    onClick = {
                        qrScanner.launch(
                            ScanOptions()
                                .setPrompt("扫描网页端云栖登录二维码")
                                .setBeepEnabled(false)
                                .setCaptureActivity(PortraitCaptureActivity::class.java)
                                .setOrientationLocked(true)
                                .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                        )
                    }
                )
            }
        }
        item("tool-web") {
            ToolRow(
                title = "打开网页版",
                trailing = "在浏览器中查看",
                isLast = true,
                onClick = {
                    runCatching {
                        val webUrl = com.yunqi.video.app.native.data.ApiClient.baseUrl().trimEnd('/')
                        val intent = android.content.Intent(
                            android.content.Intent.ACTION_VIEW,
                            android.net.Uri.parse(webUrl)
                        ).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                        context.startActivity(intent)
                    }.onFailure {
                        viewModel.pushToast("无法打开浏览器：${it.message ?: "未知错误"}")
                    }
                }
            )
        }

        item("bottom-spacer") { Spacer(Modifier.height(28.dp)) }
        item("version") {
            Box(
                Modifier.fillMaxWidth().padding(20.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    "云栖视频 v${BuildConfig.VERSION_NAME}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }

    // 清缓存确认弹窗
    if (clearCacheOpen) {
        AlertDialog(
            onDismissRequest = { clearCacheOpen = false },
            title = { Text("清除缓存") },
            text = { Text("会清除图片缓存与 WebView 数据，账号和历史会保留。") },
            confirmButton = {
                TextButton(onClick = {
                    clearCacheOpen = false
                    scope.launch {
                        clearAppCaches(context)
                        delay(200)
                        viewModel.pushToast("已清除缓存")
                    }
                }) {
                    Text(
                        "确认清除",
                        color = MaterialTheme.colorScheme.error,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = { clearCacheOpen = false }) { Text("取消") }
            }
        )
    }

    // 检查更新结果：直接弹完整 UpdateDialog（带进度条），点立即更新触发下载
    if (updateOpen && updateInfo != null) {
        ProfileUpdateDialog(
            update = updateInfo!!,
            onDismiss = { updateOpen = false },
            onDownload = {
                val url = updateInfo!!.downloadUrl.ifBlank {
                    com.yunqi.video.app.native.data.ApiClient.baseUrl().trimEnd('/') + "/downloads/yunqi-video-v1.1.9-release.apk"
                }
                com.yunqi.video.app.native.AppUpdater.startDownload(context, url)
            }
        )
    }
}

/* ────────── 顶部账户行 ────────── */

@Composable
private fun UserHeader(
    username: String?,
    role: String?,
    onLogin: () -> Unit,
    onSettings: () -> Unit
) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp, vertical = 24.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            Modifier
                .size(56.dp)
                .clip(CircleShape)
                .background(MaterialTheme.colorScheme.surfaceVariant),
            contentAlignment = Alignment.Center
        ) {
            if (username.isNullOrBlank()) {
                Icon(
                    Icons.Outlined.Person,
                    null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(28.dp)
                )
            } else {
                Text(
                    username.take(1).uppercase(),
                    style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.SemiBold),
                    color = MaterialTheme.colorScheme.onSurface
                )
            }
        }

        Spacer(Modifier.width(14.dp))

        Column(Modifier.weight(1f)) {
            Text(
                username ?: "未登录",
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurface
            )
            Spacer(Modifier.height(3.dp))
            Text(
                if (username == null) "登录后同步历史和收藏"
                else if (role == "ADMIN") "管理员账号" else "已登录",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }

        // 未登录时显示"去登录"按钮，登录后右侧只放设置齿轮
        if (username == null) {
            Box(
                Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(MaterialTheme.colorScheme.primary)
                    .clickable { onLogin() }
                    .padding(horizontal = 16.dp, vertical = 8.dp)
            ) {
                Text(
                    "去登录",
                    style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                    color = MaterialTheme.colorScheme.onPrimary
                )
            }
        } else {
            Box(
                Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .clickable { onSettings() },
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    Icons.Outlined.Settings,
                    "设置",
                    tint = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

/* ────────── 继续观看 ────────── */

@Composable
private fun ResumeCard(item: HistoryItem, onClick: () -> Unit) {
    val total = item.durationSeconds
    val pos = item.positionSeconds
    val progress = if (total > 0) (pos.toFloat() / total).coerceIn(0f, 1f) else 0f
    val seriesName = item.seriesTitle.ifBlank { item.title }
    val episodeLabel = item.episode.ifBlank { item.title.takeIf { it != seriesName } ?: "" }

    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f))
            .clickable { onClick() }
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        // 封面 16:9
        Box(
            Modifier
                .width(112.dp)
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surface),
            contentAlignment = Alignment.Center
        ) {
            if (item.cover.isNotBlank()) {
                AsyncImage(
                    model = item.cover,
                    contentDescription = null,
                    modifier = Modifier.fillMaxSize(),
                    contentScale = androidx.compose.ui.layout.ContentScale.Crop
                )
            }
            // 蒙层 + 中心播放图标
            Box(
                Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            listOf(Color.Transparent, Color.Black.copy(alpha = 0.45f))
                        )
                    )
            )
            Box(
                Modifier
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(Color.White),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    Icons.Outlined.PlayArrow,
                    null,
                    tint = Color.Black,
                    modifier = Modifier.size(18.dp)
                )
            }
            // 进度条贴底
            if (progress > 0f) {
                Box(
                    Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .height(2.dp)
                        .background(Color.White.copy(alpha = 0.2f))
                )
                Box(
                    Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth(progress)
                        .height(2.dp)
                        .background(MaterialTheme.colorScheme.primary)
                )
            }
        }

        Spacer(Modifier.width(12.dp))

        Column(Modifier.weight(1f)) {
            Text(
                "继续观看",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.primary,
                fontWeight = FontWeight.SemiBold
            )
            Spacer(Modifier.height(4.dp))
            Text(
                seriesName,
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Spacer(Modifier.height(4.dp))
            Text(
                buildString {
                    if (episodeLabel.isNotBlank()) append(episodeLabel).append(" · ")
                    if (total > 0 && pos > 0) {
                        val left = ((total - pos) / 60).coerceAtLeast(0)
                        if (left > 0) append("还剩 $left 分钟") else append("即将看完")
                    } else {
                        append("点击继续")
                    }
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }

        Icon(
            Icons.Outlined.ChevronRight,
            null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(20.dp)
        )
    }
}

/* ────────── 四宫格快捷入口 ────────── */

@Composable
private fun QuickGrid(
    historyCount: Int,
    favoritesCount: Int,
    downloadingCount: Int,
    doneDownloadsCount: Int,
    followsCount: Int,
    followsUpdatedCount: Int,
    onOpenHistory: () -> Unit,
    onOpenFavorites: () -> Unit,
    onOpenDownloads: () -> Unit,
    onOpenFollows: () -> Unit
) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f))
            .padding(vertical = 16.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        QuickCell(
            icon = Icons.Outlined.History,
            label = "观看历史",
            value = historyCount.toString(),
            modifier = Modifier.weight(1f),
            onClick = onOpenHistory
        )
        VerticalDivider()
        QuickCell(
            icon = Icons.Outlined.Star,
            label = "我的收藏",
            value = favoritesCount.toString(),
            modifier = Modifier.weight(1f),
            onClick = onOpenFavorites
        )
        VerticalDivider()
        QuickCell(
            icon = Icons.Outlined.Download,
            label = if (downloadingCount > 0) "下载中" else "我的下载",
            value = if (downloadingCount > 0)
                downloadingCount.toString()
            else doneDownloadsCount.toString(),
            highlight = downloadingCount > 0,
            modifier = Modifier.weight(1f),
            onClick = onOpenDownloads
        )
        VerticalDivider()
        QuickCell(
            icon = Icons.Outlined.Bookmark,
            label = if (followsUpdatedCount > 0) "$followsUpdatedCount 部更新" else "我的追更",
            value = followsCount.toString(),
            highlight = followsUpdatedCount > 0,
            modifier = Modifier.weight(1f),
            onClick = onOpenFollows
        )
    }
}

@Composable
private fun QuickCell(
    icon: ImageVector,
    label: String,
    value: String?,
    highlight: Boolean = false,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    Column(
        modifier
            .clip(RoundedCornerShape(8.dp))
            .clickable { onClick() }
            .padding(vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Icon(
            icon,
            null,
            tint = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.size(22.dp)
        )
        Spacer(Modifier.height(8.dp))
        if (value != null) {
            Text(
                value,
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                color = if (highlight) MaterialTheme.colorScheme.primary
                else MaterialTheme.colorScheme.onSurface
            )
            Spacer(Modifier.height(2.dp))
            Text(
                label,
                style = MaterialTheme.typography.labelSmall,
                color = if (highlight) MaterialTheme.colorScheme.primary
                else MaterialTheme.colorScheme.onSurfaceVariant
            )
        } else {
            // 设置：没有数字，只显示一行较大的文字
            Spacer(Modifier.height(6.dp))
            Text(
                label,
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurface
            )
            Spacer(Modifier.height(15.dp))
        }
    }
}

@Composable
private fun VerticalDivider() {
    Box(
        Modifier
            .width(1.dp)
            .height(36.dp)
            .background(MaterialTheme.colorScheme.outline.copy(alpha = 0.15f))
    )
}

/* ────────── 工具行（检查更新 / 清除缓存） ────────── */

@Composable
private fun ToolRow(
    title: String,
    trailing: String,
    isFirst: Boolean = false,
    isLast: Boolean = false,
    onClick: () -> Unit
) {
    val shape = when {
        isFirst && isLast -> RoundedCornerShape(12.dp)
        isFirst -> RoundedCornerShape(topStart = 12.dp, topEnd = 12.dp)
        isLast -> RoundedCornerShape(bottomStart = 12.dp, bottomEnd = 12.dp)
        else -> RoundedCornerShape(0.dp)
    }
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f))
                .clickable { onClick() }
                .padding(horizontal = 18.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                title,
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f)
            )
            Text(
                trailing,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(Modifier.width(6.dp))
            Icon(
                Icons.Outlined.ChevronRight,
                null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp)
            )
        }
        // 中间分隔线（非首条不需要）
        if (!isLast) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f))
                    .padding(start = 18.dp)
                    .height(1.dp)
                    .background(MaterialTheme.colorScheme.outline.copy(alpha = 0.12f))
            )
        }
    }
}

/* ────────── 清缓存（与 SettingsScreen 中的实现一致） ────────── */

private fun clearAppCaches(context: android.content.Context) {
    runCatching { context.cacheDir.listFiles()?.forEach { it.deleteRecursively() } }
    runCatching {
        android.webkit.WebStorage.getInstance().deleteAllData()
        android.webkit.CookieManager.getInstance().removeAllCookies(null)
    }
    runCatching { coil.Coil.imageLoader(context).memoryCache?.clear() }
}

/* ────────── 检查更新对话框（带实时进度条,与 SettingsScreen 同款） ────────── */

@Composable
private fun ProfileUpdateDialog(
    update: com.yunqi.video.app.native.data.AppUpdate,
    onDismiss: () -> Unit,
    onDownload: () -> Unit
) {
    val progress by com.yunqi.video.app.native.AppUpdater.progressFlow.collectAsState()
    val isDownloading = progress.active
    val isFinished = progress.percent == 100 && !progress.active && progress.status.contains("完成")
    AlertDialog(
        onDismissRequest = { if (!isDownloading) onDismiss() },
        title = { Text(update.title.ifBlank { if (update.hasUpdate) "发现新版本" else "已是最新版本" }) },
        text = {
            Column(verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(6.dp)) {
                if (update.hasUpdate) {
                    Text(
                        "最新版本：v${update.latestVersion}",
                        style = MaterialTheme.typography.titleMedium
                    )
                    if (update.message.isNotBlank()) {
                        Text(
                            update.message,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    update.changelog.forEach {
                        Text(
                            "· $it",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    if (isDownloading || progress.percent == 100) {
                        Spacer(Modifier.size(8.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                progress.status.ifBlank { "下载中" },
                                style = MaterialTheme.typography.labelMedium,
                                modifier = Modifier.weight(1f)
                            )
                            Text(
                                if (progress.percent >= 0) "${progress.percent}%" else "...",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.primary,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                        Spacer(Modifier.size(4.dp))
                        if (progress.percent >= 0) {
                            androidx.compose.material3.LinearProgressIndicator(
                                progress = { progress.percent / 100f },
                                modifier = Modifier.fillMaxWidth(),
                                color = MaterialTheme.colorScheme.primary
                            )
                        } else {
                            androidx.compose.material3.LinearProgressIndicator(
                                modifier = Modifier.fillMaxWidth(),
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                        if (progress.totalBytes > 0L) {
                            Spacer(Modifier.size(4.dp))
                            val mb = 1024.0 * 1024.0
                            Text(
                                "%.1f / %.1f MB".format(
                                    progress.downloadedBytes / mb,
                                    progress.totalBytes / mb
                                ),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                } else {
                    Text(
                        "当前版本 v${update.currentVersion} 已是最新",
                        style = MaterialTheme.typography.bodyMedium
                    )
                }
            }
        },
        confirmButton = {
            if (update.hasUpdate) {
                when {
                    isFinished -> TextButton(onClick = onDismiss) { Text("已开始安装") }
                    isDownloading -> TextButton(onClick = {}, enabled = false) { Text("下载中…") }
                    else -> TextButton(onClick = onDownload) { Text("立即更新") }
                }
            } else {
                TextButton(onClick = onDismiss) { Text("好的") }
            }
        },
        dismissButton = if (update.hasUpdate && !isDownloading) {
            { TextButton(onClick = onDismiss) { Text("稍后") } }
        } else null
    )
}
