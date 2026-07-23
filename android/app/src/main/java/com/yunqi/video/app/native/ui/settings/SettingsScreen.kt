package com.yunqi.video.app.native.ui.settings

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.Brush
import androidx.compose.material.icons.outlined.BugReport
import androidx.compose.material.icons.outlined.Cached
import androidx.compose.material.icons.outlined.Cast
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FastForward
import androidx.compose.material.icons.outlined.FormatSize
import androidx.compose.material.icons.outlined.HighQuality
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Palette
import androidx.compose.material.icons.outlined.PictureInPicture
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.ScreenRotation
import androidx.compose.material.icons.outlined.Security
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material.icons.outlined.Sort
import androidx.compose.material.icons.outlined.Speed
import androidx.compose.material.icons.outlined.Storage
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material.icons.outlined.ViewAgenda
import androidx.compose.material.icons.outlined.Wifi
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yunqi.video.app.BuildConfig
import com.yunqi.video.app.native.data.AppUpdate
import com.yunqi.video.app.native.data.Prefs
import com.yunqi.video.app.native.ui.AppViewModel

/**
 * 设置页：账号 / 播放偏好 / 外观 / 系统 / 关于。
 */
@Composable
fun SettingsScreen(
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onLogout: () -> Unit
) {
    val context = LocalContext.current
    val prefs = remember { Prefs.get(context) }

    var autoPlay by remember { mutableStateOf(prefs.autoPlay) }
    var quality by remember { mutableStateOf(prefs.preferredQuality) }
    var platform by remember { mutableStateOf(prefs.preferredPlatform) }
    var themeMode by remember { mutableStateOf(prefs.themeMode) }
    var dynamicColor by remember { mutableStateOf(prefs.dynamicColor) }
    var pipEnabled by remember { mutableStateOf(prefs.pipEnabled) }
    var orientationLock by remember { mutableStateOf(prefs.orientationLock) }
    var skipIntro by remember { mutableStateOf(prefs.skipIntroSeconds) }
    var playbackRate by remember { mutableStateOf(prefs.preferredPlaybackRate) }
    var lastCastName by remember { mutableStateOf(prefs.lastCastDeviceName) }
    var defaultSort by remember { mutableStateOf(prefs.defaultSort) }
    var historyLimit by remember { mutableStateOf(prefs.historyLimit) }
    var fontScale by remember { mutableStateOf(prefs.fontScale) }
    var startupTab by remember { mutableStateOf(prefs.startupTab) }
    var tabBarAlways by remember { mutableStateOf(prefs.tabBarAlwaysVisible) }
    var doubleTapFullscreen by remember { mutableStateOf(prefs.doubleTapFullscreen) }
    var backgroundPlay by remember { mutableStateOf(prefs.backgroundPlay) }
    var qualityOpen by remember { mutableStateOf(false) }
    var platformOpen by remember { mutableStateOf(false) }
    var themeOpen by remember { mutableStateOf(false) }
    var orientationOpen by remember { mutableStateOf(false) }
    var aboutOpen by remember { mutableStateOf(false) }
    var skipIntroOpen by remember { mutableStateOf(false) }
    var rateOpen by remember { mutableStateOf(false) }
    var sortOpen by remember { mutableStateOf(false) }
    var historyLimitOpen by remember { mutableStateOf(false) }
    var fontScaleOpen by remember { mutableStateOf(false) }
    var startupOpen by remember { mutableStateOf(false) }
    var feedbackOpen by remember { mutableStateOf(false) }
    var passwordOpen by remember { mutableStateOf(false) }
    var updateInfo by remember { mutableStateOf<AppUpdate?>(null) }
    var updateOpen by remember { mutableStateOf(false) }
    var clearCacheOpen by remember { mutableStateOf(false) }

    LazyColumn(
        Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)
    ) {
        item { TopBar(onBack) }

        // ─── 账号 ─────────────────────────────────
        item { GroupHeader("账号") }
        item {
            SettingItem(
                icon = Icons.Outlined.Lock,
                title = "修改密码",
                subtitle = "登录密码",
                onClick = { passwordOpen = true }
            )
        }

        // ─── 播放 ─────────────────────────────────
        item { GroupHeader("播放") }
        item {
            SettingSwitchItem(
                icon = Icons.Outlined.PlayCircle,
                title = "自动播放",
                subtitle = "进入播放页后自动开始",
                checked = autoPlay,
                onChange = {
                    autoPlay = it
                    prefs.autoPlay = it
                }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.HighQuality,
                title = "默认画质",
                subtitle = qualityLabel(quality),
                onClick = { qualityOpen = true }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.Bolt,
                title = "默认平台",
                subtitle = platformLabel(platform),
                onClick = { platformOpen = true }
            )
        }
        item {
            SettingSwitchItem(
                icon = Icons.Outlined.PictureInPicture,
                title = "画中画（小窗）",
                subtitle = "按 Home 键时若播放页支持小窗就进入；解析站不支持时无效",
                checked = pipEnabled,
                onChange = {
                    pipEnabled = it
                    prefs.pipEnabled = it
                }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.FastForward,
                title = "跳过片头",
                subtitle = if (skipIntro <= 0) "关闭" else "每集自动跳过前 ${skipIntro}s",
                onClick = { skipIntroOpen = true }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.Speed,
                title = "默认倍速",
                subtitle = "${"%.2g".format(playbackRate)}x",
                onClick = { rateOpen = true }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.Cast,
                title = "上次投屏设备",
                subtitle = if (lastCastName.isBlank()) "尚未投屏过 · 在播放页右上角投屏" else "$lastCastName · 下次扫描自动置顶",
                onClick = {
                    if (lastCastName.isNotBlank()) {
                        prefs.lastCastDeviceId = ""
                        prefs.lastCastDeviceName = ""
                        lastCastName = ""
                    }
                }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.ScreenRotation,
                title = "屏幕方向",
                subtitle = orientationLabel(orientationLock),
                onClick = { orientationOpen = true }
            )
        }

        // ─── 内容 ─────────────────────────────────
        item { GroupHeader("内容") }
        item {
            SettingItem(
                icon = Icons.Outlined.Sort,
                title = "默认排序",
                subtitle = sortLabel(defaultSort),
                onClick = { sortOpen = true }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.Storage,
                title = "历史记录上限",
                subtitle = "最多保留 $historyLimit 条",
                onClick = { historyLimitOpen = true }
            )
        }

        // ─── 外观 ─────────────────────────────────
        item { GroupHeader("外观") }
        item {
            SettingItem(
                icon = Icons.Outlined.Brush,
                title = "深色模式",
                subtitle = themeLabel(themeMode),
                onClick = { themeOpen = true }
            )
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            item {
                SettingSwitchItem(
                    icon = Icons.Outlined.Palette,
                    title = "动态色（Material You）",
                    subtitle = "跟随系统壁纸",
                    checked = dynamicColor,
                    onChange = {
                        dynamicColor = it
                        prefs.dynamicColor = it
                    }
                )
            }
        }
        item {
            SettingItem(
                icon = Icons.Outlined.FormatSize,
                title = "字体大小",
                subtitle = fontScaleLabel(fontScale),
                onClick = { fontScaleOpen = true }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.Home,
                title = "启动页",
                subtitle = startupLabel(startupTab),
                onClick = { startupOpen = true }
            )
        }
        item {
            SettingSwitchItem(
                icon = Icons.Outlined.ViewAgenda,
                title = "底部 Tab 栏始终显示",
                subtitle = "关闭后下滑会自动隐藏，上滑或切 Tab 时再回来",
                checked = tabBarAlways,
                onChange = {
                    tabBarAlways = it
                    prefs.tabBarAlwaysVisible = it
                    if (it) com.yunqi.video.app.native.ui.BottomBarVisibility.visible = true
                }
            )
        }
        item {
            SettingSwitchItem(
                icon = Icons.Outlined.PictureInPicture,
                title = "双击播放区切换全屏",
                subtitle = "在内嵌播放器双击可切换/退出全屏；解析站不支持时无效",
                checked = doubleTapFullscreen,
                onChange = {
                    doubleTapFullscreen = it
                    prefs.doubleTapFullscreen = it
                }
            )
        }
        item {
            SettingSwitchItem(
                icon = Icons.Outlined.PictureInPicture,
                title = "后台继续播放",
                subtitle = "切走 app 后保留声音（依赖解析站行为，部分平台仍会暂停）",
                checked = backgroundPlay,
                onChange = {
                    backgroundPlay = it
                    prefs.backgroundPlay = it
                }
            )
        }

        // ─── 系统 ─────────────────────────────────
        item { GroupHeader("系统") }
        item {
            SettingItem(
                icon = Icons.Outlined.Cached,
                title = "清除缓存",
                subtitle = "清除图片缓存与 WebView 数据",
                onClick = { clearCacheOpen = true }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.Wifi,
                title = "网络设置",
                subtitle = "打开系统网络设置",
                onClick = {
                    runCatching { context.startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS)) }
                }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.Security,
                title = "安装未知来源应用",
                subtitle = "用于自更新安装",
                onClick = {
                    runCatching {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            context.startActivity(
                                Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
                            )
                        } else {
                            context.startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS))
                        }
                    }
                }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.Smartphone,
                title = "应用详情",
                subtitle = "权限 / 存储 / 通知",
                onClick = {
                    runCatching {
                        context.startActivity(
                            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))
                        )
                    }
                }
            )
        }

        // ─── 关于 ─────────────────────────────────
        item { GroupHeader("关于") }
        item {
            SettingItem(
                icon = Icons.Outlined.SystemUpdate,
                title = "检查更新",
                subtitle = "v${BuildConfig.VERSION_NAME}",
                onClick = {
                    viewModel.checkUpdate { result ->
                        updateInfo = result
                        updateOpen = true
                    }
                }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.Public,
                title = "打开网页版",
                subtitle = "115.159.212.190",
                onClick = {
                    runCatching {
                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("http://115.159.212.190/")))
                    }
                }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.Description,
                title = "用户协议与隐私",
                subtitle = "查看服务条款",
                onClick = {
                    runCatching {
                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("http://115.159.212.190/terms.html")))
                    }
                }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.BugReport,
                title = "报告问题",
                subtitle = "把卡住/出错信息一键发给开发",
                onClick = { feedbackOpen = true }
            )
        }
        item {
            SettingItem(
                icon = Icons.Outlined.Info,
                title = "关于云栖视频",
                subtitle = "v${BuildConfig.VERSION_NAME} (build ${BuildConfig.VERSION_CODE})",
                onClick = { aboutOpen = true }
            )
        }

        // ─── 退出登录（危险）─────────────────────
        item { Spacer(Modifier.height(16.dp)) }
        item {
            DangerItem(title = "退出登录", onClick = onLogout)
        }
        item { Spacer(Modifier.height(40.dp)) }
    }

    if (passwordOpen) {
        ChangePasswordDialog(
            onDismiss = { passwordOpen = false },
            onSubmit = { old, new ->
                viewModel.changePassword(old, new) { ok, _ -> if (ok) passwordOpen = false }
            }
        )
    }
    if (orientationOpen) {
        ChooseDialog(
            title = "屏幕方向",
            options = listOf("auto" to "自动旋转", "lock_landscape" to "锁定横屏", "lock_portrait" to "锁定竖屏"),
            selected = orientationLock,
            onDismiss = { orientationOpen = false },
            onPick = {
                orientationLock = it
                prefs.orientationLock = it
                orientationOpen = false
            }
        )
    }
    if (qualityOpen) {
        ChooseDialog(
            title = "默认画质",
            options = listOf("auto" to "自动", "hd" to "高清 720P", "shd" to "超清 1080P", "fhd" to "蓝光 4K"),
            selected = quality,
            onDismiss = { qualityOpen = false },
            onPick = {
                quality = it
                prefs.preferredQuality = it
                qualityOpen = false
            }
        )
    }
    if (platformOpen) {
        ChooseDialog(
            title = "默认平台",
            options = listOf(
                "" to "全部平台（推荐）",
                "tencent" to "腾讯视频",
                "bilibili" to "哔哩哔哩",
                "iqiyi" to "爱奇艺",
                "youku" to "优酷",
                "mgtv" to "芒果TV"
            ),
            selected = platform,
            onDismiss = { platformOpen = false },
            onPick = {
                platform = it
                prefs.preferredPlatform = it
                platformOpen = false
            }
        )
    }
    if (themeOpen) {
        ChooseDialog(
            title = "深色模式",
            options = listOf("system" to "跟随系统", "light" to "浅色", "dark" to "深色"),
            selected = themeMode,
            onDismiss = { themeOpen = false },
            onPick = {
                themeMode = it
                prefs.themeMode = it
                themeOpen = false
            }
        )
    }
    if (clearCacheOpen) {
        AlertDialog(
            onDismissRequest = { clearCacheOpen = false },
            title = { Text("清除缓存") },
            text = { Text("会清掉图片缓存与 WebView Cookie。需要重新登录吗？账号会保留。") },
            confirmButton = {
                TextButton(onClick = {
                    clearAppCaches(context)
                    viewModel.consumeToast()
                    clearCacheOpen = false
                }) { Text("确认清除") }
            },
            dismissButton = { TextButton(onClick = { clearCacheOpen = false }) { Text("取消") } }
        )
    }
    if (aboutOpen) {
        AlertDialog(
            onDismissRequest = { aboutOpen = false },
            title = { Text("关于云栖视频") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("版本：v${BuildConfig.VERSION_NAME} (build ${BuildConfig.VERSION_CODE})")
                    Text("引擎：ExoPlayer Media3 + Compose Material 3", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text("支持腾讯视频、哔哩哔哩等多平台聚合解析与 DLNA 投屏。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            },
            confirmButton = { TextButton(onClick = { aboutOpen = false }) { Text("好的") } }
        )
    }
    if (updateOpen && updateInfo != null) {
        UpdateDialog(
            update = updateInfo!!,
            onDismiss = { updateOpen = false },
            onDownload = {
                val url = updateInfo!!.downloadUrl.ifBlank {
                    com.yunqi.video.app.native.data.ApiClient.baseUrl().trimEnd('/') + "/downloads/yunqi-video-v1.1.9-release.apk"
                }
                com.yunqi.video.app.native.AppUpdater.startDownload(context, url)
                updateOpen = false
            }
        )
    }
    if (skipIntroOpen) {
        ChooseDialog(
            title = "跳过片头",
            options = listOf(
                "0" to "关闭",
                "15" to "前 15 秒",
                "30" to "前 30 秒",
                "60" to "前 60 秒（约 1 分钟）",
                "90" to "前 90 秒（约 1.5 分钟）"
            ),
            selected = skipIntro.toString(),
            onDismiss = { skipIntroOpen = false },
            onPick = {
                val v = it.toIntOrNull() ?: 0
                skipIntro = v
                prefs.skipIntroSeconds = v
                skipIntroOpen = false
            }
        )
    }
    if (rateOpen) {
        ChooseDialog(
            title = "默认倍速",
            options = listOf(
                "0.75" to "0.75x", "1.0" to "1.0x（标准）",
                "1.25" to "1.25x", "1.5" to "1.5x",
                "2.0" to "2.0x", "3.0" to "3.0x"
            ),
            selected = playbackRate.toString(),
            onDismiss = { rateOpen = false },
            onPick = {
                val v = it.toFloatOrNull() ?: 1.0f
                playbackRate = v
                prefs.preferredPlaybackRate = v
                rateOpen = false
            }
        )
    }
    if (sortOpen) {
        ChooseDialog(
            title = "默认排序",
            options = listOf(
                "hot" to "热度",
                "time" to "更新时间",
                "episode" to "集数"
            ),
            selected = defaultSort,
            onDismiss = { sortOpen = false },
            onPick = {
                defaultSort = it
                prefs.defaultSort = it
                sortOpen = false
            }
        )
    }
    if (historyLimitOpen) {
        ChooseDialog(
            title = "历史记录上限",
            options = listOf(
                "50" to "保留 50 条",
                "100" to "保留 100 条",
                "200" to "保留 200 条"
            ),
            selected = historyLimit.toString(),
            onDismiss = { historyLimitOpen = false },
            onPick = {
                val v = it.toIntOrNull() ?: 50
                historyLimit = v
                prefs.historyLimit = v
                historyLimitOpen = false
            }
        )
    }
    if (fontScaleOpen) {
        ChooseDialog(
            title = "字体大小",
            options = listOf(
                "small" to "小",
                "medium" to "中（默认）",
                "large" to "大"
            ),
            selected = fontScale,
            onDismiss = { fontScaleOpen = false },
            onPick = {
                fontScale = it
                prefs.fontScale = it
                fontScaleOpen = false
            }
        )
    }
    if (startupOpen) {
        ChooseDialog(
            title = "启动页",
            options = listOf(
                "home" to "首页",
                "find" to "找视频",
                "last" to "上次离开的位置"
            ),
            selected = startupTab,
            onDismiss = { startupOpen = false },
            onPick = {
                startupTab = it
                prefs.startupTab = it
                startupOpen = false
            }
        )
    }
    if (feedbackOpen) {
        FeedbackDialog(
            onDismiss = { feedbackOpen = false },
            onSubmit = { msg ->
                viewModel.reportFeedback(msg) { feedbackOpen = false }
            }
        )
    }
}

@Composable
private fun TopBar(onBack: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, null) }
        Text("设置", style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.SemiBold), color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.padding(horizontal = 4.dp))
    }
}

@Composable
private fun GroupHeader(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Medium),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 24.dp, vertical = 12.dp)
    )
}

@Composable
private fun SettingItem(
    icon: ImageVector,
    title: String,
    subtitle: String,
    onClick: () -> Unit,
    trailing: (@Composable () -> Unit)? = null
) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surface)
            .clickable { onClick() }
            .padding(horizontal = 20.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            Modifier
                .size(34.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.10f)),
            contentAlignment = Alignment.Center
        ) {
            Icon(icon, null, tint = MaterialTheme.colorScheme.primary)
        }
        Spacer(Modifier.size(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface)
            if (subtitle.isNotBlank()) {
                Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (trailing != null) trailing() else Icon(Icons.Outlined.ChevronRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun SettingSwitchItem(
    icon: ImageVector,
    title: String,
    subtitle: String,
    checked: Boolean,
    onChange: (Boolean) -> Unit
) {
    SettingItem(
        icon = icon,
        title = title,
        subtitle = subtitle,
        onClick = { onChange(!checked) },
        trailing = {
            Switch(
                checked = checked,
                onCheckedChange = onChange,
                colors = SwitchDefaults.colors(
                    checkedThumbColor = MaterialTheme.colorScheme.onPrimary,
                    checkedTrackColor = MaterialTheme.colorScheme.primary,
                    uncheckedTrackColor = MaterialTheme.colorScheme.surfaceVariant
                )
            )
        }
    )
}

@Composable
private fun DangerItem(title: String, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.surface)
            .clickable { onClick() }
            .padding(horizontal = 20.dp, vertical = 16.dp),
        horizontalArrangement = Arrangement.Center
    ) {
        Text(
            title,
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.error
        )
    }
}

@Composable
private fun ChooseDialog(
    title: String,
    options: List<Pair<String, String>>,
    selected: String,
    onDismiss: () -> Unit,
    onPick: (String) -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                options.forEach { (key, label) ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable { onPick(key) }
                            .padding(vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        RadioButton(selected = selected == key, onClick = { onPick(key) })
                        Spacer(Modifier.size(8.dp))
                        Text(label, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("关闭") } }
    )
}

@Composable
private fun UpdateDialog(update: AppUpdate, onDismiss: () -> Unit, onDownload: () -> Unit) {
    val progress by com.yunqi.video.app.native.AppUpdater.progressFlow.collectAsStateWithLifecycle()
    val isDownloading = progress.active
    val isFinished = progress.percent == 100 && !progress.active && progress.status.contains("完成")
    AlertDialog(
        onDismissRequest = { if (!isDownloading) onDismiss() },
        title = { Text(update.title.ifBlank { if (update.hasUpdate) "发现新版本" else "已是最新版本" }) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (update.hasUpdate) {
                    Text("最新版本：v${update.latestVersion}", style = MaterialTheme.typography.titleMedium)
                    if (update.message.isNotBlank()) Text(update.message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    update.changelog.forEach {
                        Text("· $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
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
                            LinearProgressIndicator(
                                progress = { progress.percent / 100f },
                                modifier = Modifier.fillMaxWidth(),
                                color = MaterialTheme.colorScheme.primary
                            )
                        } else {
                            LinearProgressIndicator(
                                modifier = Modifier.fillMaxWidth(),
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                        if (progress.totalBytes > 0L) {
                            Spacer(Modifier.size(4.dp))
                            val mb = 1024.0 * 1024.0
                            Text(
                                "%.1f / %.1f MB".format(progress.downloadedBytes / mb, progress.totalBytes / mb),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                } else {
                    Text("当前版本 v${update.currentVersion} 已是最新", style = MaterialTheme.typography.bodyMedium)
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

private fun qualityLabel(q: String): String = when (q) {
    "hd" -> "高清 720P"
    "shd" -> "超清 1080P"
    "fhd" -> "蓝光 4K"
    else -> "自动"
}

private fun platformLabel(p: String): String = when (p) {
    "" -> "全部平台"
    "bilibili" -> "哔哩哔哩"
    "iqiyi" -> "爱奇艺"
    "youku" -> "优酷"
    "mgtv" -> "芒果TV"
    "tencent" -> "腾讯视频"
    else -> "全部平台"
}

private fun themeLabel(t: String): String = when (t) {
    "light" -> "浅色"
    "dark" -> "深色"
    else -> "跟随系统"
}

private fun clearAppCaches(context: Context) {
    runCatching { context.cacheDir.listFiles()?.forEach { it.deleteRecursively() } }
    runCatching {
        android.webkit.WebStorage.getInstance().deleteAllData()
        android.webkit.CookieManager.getInstance().removeAllCookies(null)
    }
    runCatching { coil.Coil.imageLoader(context).memoryCache?.clear() }
}


@Composable
private fun ChangePasswordDialog(onDismiss: () -> Unit, onSubmit: (String, String) -> Unit) {
    var old by remember { mutableStateOf("") }
    var newPwd by remember { mutableStateOf("") }
    var confirmPwd by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("修改密码") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                androidx.compose.material3.OutlinedTextField(
                    value = old, onValueChange = { old = it },
                    label = { Text("原密码") }, singleLine = true,
                    visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                        keyboardType = androidx.compose.ui.text.input.KeyboardType.Password
                    ),
                    modifier = Modifier.fillMaxWidth()
                )
                androidx.compose.material3.OutlinedTextField(
                    value = newPwd, onValueChange = { newPwd = it },
                    label = { Text("新密码（≥6 位）") }, singleLine = true,
                    visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                        keyboardType = androidx.compose.ui.text.input.KeyboardType.Password
                    ),
                    modifier = Modifier.fillMaxWidth()
                )
                androidx.compose.material3.OutlinedTextField(
                    value = confirmPwd, onValueChange = { confirmPwd = it },
                    label = { Text("确认新密码") }, singleLine = true,
                    visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                        keyboardType = androidx.compose.ui.text.input.KeyboardType.Password
                    ),
                    modifier = Modifier.fillMaxWidth()
                )
                if (error != null) Text(error!!, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            }
        },
        confirmButton = {
            TextButton(onClick = {
                error = when {
                    newPwd.length < 6 -> "新密码至少 6 位"
                    newPwd != confirmPwd -> "两次输入不一致"
                    else -> null
                }
                if (error == null) onSubmit(old, newPwd)
            }) { Text("提交") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } }
    )
}


private fun orientationLabel(value: String): String = when (value) {
    "lock_landscape" -> "锁定横屏"
    "lock_portrait" -> "锁定竖屏"
    else -> "自动旋转"
}

private fun sortLabel(v: String): String = when (v) {
    "time" -> "更新时间"
    "episode" -> "集数"
    else -> "热度"
}

private fun fontScaleLabel(v: String): String = when (v) {
    "small" -> "小"
    "large" -> "大"
    else -> "中（默认）"
}

private fun startupLabel(v: String): String = when (v) {
    "find" -> "找视频"
    "last" -> "上次离开的位置"
    else -> "首页"
}

@Composable
private fun FeedbackDialog(onDismiss: () -> Unit, onSubmit: (String) -> Unit) {
    var text by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("报告问题") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "描述一下你遇到的问题或建议（最多 2000 字）。提交时会附带最近的日志，方便定位。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                androidx.compose.material3.OutlinedTextField(
                    value = text,
                    onValueChange = { if (it.length <= 2000) text = it },
                    placeholder = { Text("例如：搜索仙逆点开第 3 集闪退；播放页投屏小米电视没反应；…") },
                    minLines = 4,
                    maxLines = 10,
                    modifier = Modifier.fillMaxWidth()
                )
                Text(
                    "${text.length} / 2000",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = text.trim().length >= 4,
                onClick = { onSubmit(text.trim()) }
            ) { Text("提交") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } }
    )
}
