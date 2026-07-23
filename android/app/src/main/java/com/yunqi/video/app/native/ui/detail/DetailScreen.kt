package com.yunqi.video.app.native.ui.detail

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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Favorite
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.yunqi.video.app.native.data.Episode
import com.yunqi.video.app.native.data.EpisodesResult
import com.yunqi.video.app.native.data.VideoMeta
import com.yunqi.video.app.native.ui.AppViewModel
import com.yunqi.video.app.native.ui.components.LoadingState
import com.yunqi.video.app.native.ui.components.PrimaryButton
import com.yunqi.video.app.native.ui.components.SectionHeader
import com.yunqi.video.app.native.ui.player.EmbeddedPlayer

/**
 * 视频详情页：海报 + 简介 + 剧集网格。点剧集触发解析 → 播放。
 */
@Composable
fun DetailScreen(
    sourceUrl: String,
    initialTitle: String,
    platform: String,
    viewModel: AppViewModel,
    onBack: () -> Unit,
    initialEpisodeLabel: String = ""
) {
    var meta by remember { mutableStateOf<VideoMeta?>(null) }
    var episodesResult by remember { mutableStateOf<EpisodesResult?>(null) }
    var loadingMeta by remember { mutableStateOf(true) }
    var loadingEpisodes by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var effectivePlatform by remember(sourceUrl, platform) {
        mutableStateOf(inferPlatformFromUrl(sourceUrl).ifBlank { platform })
    }
    // 当前正在内联播放的单集 URL；null 时显示海报+开始播放按钮
    var currentPlayUrl by remember { mutableStateOf<String?>(null) }
    var currentPlayLabel by remember { mutableStateOf("") }
    val state by viewModel.state.collectAsStateWithLifecycle()

    LaunchedEffect(sourceUrl) {
        loadingMeta = true
        viewModel.videoMeta(sourceUrl)
            .onSuccess { meta = it }
            .onFailure { error = it.message }
        loadingMeta = false
        // 清洗后的纯片名才能去匹配剧集
        val rawTitle = meta?.title?.ifBlank { initialTitle } ?: initialTitle
        val cleanTitle = com.yunqi.video.app.native.util.TitleSanitizer.clean(rawTitle)
        // 用 sourceUrl 反推真实平台，比路由传来的 platform 准。
        // 历史/收藏里的条目 platform 字段经常是空 / "tencent" 占位，但 sourceUrl 才是真。
        val inferredPlatform = inferPlatformFromUrl(sourceUrl).ifBlank { platform }
        if (cleanTitle.isNotBlank()) {
            loadingEpisodes = true
            // 先用推断的 platform 查；查不到再降级用空 platform 让后端聚合
            viewModel.episodes(inferredPlatform, cleanTitle)
                .onSuccess { result ->
                    if (result.ok && result.items.isNotEmpty()) {
                        episodesResult = result
                        effectivePlatform = result.platform.ifBlank { inferredPlatform }
                    } else {
                        // 平台特定查询没结果，降级聚合
                        viewModel.episodes("", cleanTitle)
                            .onSuccess { fb ->
                                episodesResult = fb
                                if (fb.ok) effectivePlatform = fb.platform
                            }
                            .onFailure { episodesResult = result }
                    }
                }
                .onFailure {
                    // 直接降级聚合
                    viewModel.episodes("", cleanTitle)
                        .onSuccess { fb ->
                            episodesResult = fb
                            if (fb.ok) effectivePlatform = fb.platform
                        }
                        .onFailure { /* 无剧集是常态，不报错 */ }
                }
            loadingEpisodes = false
        }
    }

    val context = LocalContext.current
    val favorited = viewModel.isFavorited(sourceUrl)
    val follows by com.yunqi.video.app.native.follow.FollowManager.followsFlow.collectAsState()
    val followed = remember(follows, sourceUrl) {
        follows.any { it.sourceUrl == sourceUrl }
    }

    // 进入已追更剧的详情页 → 清掉"有更新"红点
    LaunchedEffect(sourceUrl, episodesResult) {
        if (followed && episodesResult != null) {
            com.yunqi.video.app.native.follow.FollowManager.markSeen(context, sourceUrl)
        }
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        TopBar(
            onBack = onBack,
            favorited = favorited,
            onFavorite = {
                val title = meta?.title?.ifBlank { initialTitle } ?: initialTitle
                viewModel.toggleFavorite(
                    com.yunqi.video.app.native.data.FavoriteItem(
                        sourceUrl = sourceUrl,
                        title = title,
                        seriesTitle = title,
                        episode = meta?.episode.orEmpty(),
                        cover = meta?.cover.orEmpty(),
                        platform = effectivePlatform,
                        platformLabel = platformLabel(effectivePlatform)
                    )
                )
            },
            followed = followed,
            onFollow = {
                if (followed) {
                    com.yunqi.video.app.native.follow.FollowManager.unfollow(context, sourceUrl)
                    viewModel.pushToast("已取消追更")
                } else {
                    val rawTitleH = meta?.title?.ifBlank { initialTitle } ?: initialTitle
                    val seriesClean = com.yunqi.video.app.native.util.TitleSanitizer.clean(rawTitleH).ifBlank { rawTitleH }
                    // 真实可观看集数：sanitizeEpisodes 过滤掉花絮/预告后的 size，比 total 更准
                    val realTotal = sanitizeEpisodes(episodesResult).size
                    com.yunqi.video.app.native.follow.FollowManager.follow(
                        context = context,
                        sourceUrl = sourceUrl,
                        title = rawTitleH,
                        seriesTitle = seriesClean,
                        cover = meta?.cover.orEmpty(),
                        platform = effectivePlatform,
                        currentTotal = realTotal
                    )
                    viewModel.pushToast("已加入追更，新一集会通知你")
                }
            },
            onShare = {
                val title = meta?.title?.ifBlank { initialTitle } ?: initialTitle
                val text = if (title.isNotBlank()) "$title\n$sourceUrl" else sourceUrl
                runCatching {
                    val intent = android.content.Intent(android.content.Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(android.content.Intent.EXTRA_TEXT, text)
                    }
                    context.startActivity(android.content.Intent.createChooser(intent, "分享视频"))
                }
            }
        )
        if (loadingMeta) {
            LoadingState("正在拉取视频信息…")
            return@Column
        }
        val cleanEpisodes = remember(episodesResult) { sanitizeEpisodes(episodesResult) }
        val officialPlaybackReady = cleanEpisodes.isNotEmpty()
        val officialPlaybackStatus = when {
            loadingEpisodes -> "正在匹配官方播放页面…"
            officialPlaybackReady -> null
            else -> friendlyEpisodeMessage(
                episodesResult?.message?.takeIf { it.isNotBlank() }
                    ?: "暂未匹配到官方播放页面",
            )
        }
        // 进入详情时,优先选"用户上次看到的那一集"。
        // 匹配策略：① sourceUrl 完全相等 → ② episode 标签相等 → ③ 都没匹配才退回第 1 集
        // 这样从历史 / 继续观看 / 追更点进来时不会被强制重置到第 1 集。
        LaunchedEffect(cleanEpisodes) {
            if (currentPlayLabel.isBlank() && cleanEpisodes.isNotEmpty()) {
                val matchByUrl = if (sourceUrl.isNotBlank())
                    cleanEpisodes.firstOrNull { it.url == sourceUrl } else null
                val matchByLabel = if (matchByUrl == null && initialEpisodeLabel.isNotBlank())
                    cleanEpisodes.firstOrNull {
                        it.label.equals(initialEpisodeLabel, ignoreCase = true) ||
                                it.episode.equals(initialEpisodeLabel, ignoreCase = true)
                    } else null
                val target = matchByUrl ?: matchByLabel ?: cleanEpisodes.first()
                currentPlayLabel = target.label
            }
        }
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 24.dp)
        ) {
            // 顶部 16:9 区：未点播放时是海报+大按钮，点过之后是 WebView 内联播放器
            item("hero") {
                if (currentPlayUrl != null) {
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 20.dp, vertical = 8.dp)
                            .aspectRatio(16f / 9f)
                            .clip(RoundedCornerShape(16.dp))
                            .background(Color.Black)
                    ) {
                        val rawTitle = meta?.title?.ifBlank { initialTitle } ?: initialTitle
                        EmbeddedPlayer(
                            sourceUrl = currentPlayUrl!!,
                            parsers = state.settings.parserApis,
                            title = com.yunqi.video.app.native.util.TitleSanitizer.clean(rawTitle),
                            viewModel = viewModel,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                } else {
                    Hero(
                        meta = meta,
                        fallbackTitle = initialTitle,
                        statusMessage = officialPlaybackStatus,
                        onPlay = if (officialPlaybackReady) {
                            {
                            // 海报点中央按钮：优先恢复用户上次看的那一集，没匹配才选第 1 集
                            val matchByUrl = if (sourceUrl.isNotBlank())
                                cleanEpisodes.firstOrNull { it.url == sourceUrl } else null
                            val matchByLabel = if (matchByUrl == null && initialEpisodeLabel.isNotBlank())
                                cleanEpisodes.firstOrNull {
                                    it.label.equals(initialEpisodeLabel, ignoreCase = true) ||
                                            it.episode.equals(initialEpisodeLabel, ignoreCase = true)
                                } else null
                            val first = matchByUrl ?: matchByLabel ?: cleanEpisodes.firstOrNull()
                            val rawTitleHero = meta?.title?.ifBlank { initialTitle } ?: initialTitle
                            val cleanTitleHero = com.yunqi.video.app.native.util.TitleSanitizer.clean(rawTitleHero)
                            val coverHero = meta?.cover.orEmpty().ifBlank { viewModel.lookupCoverByTitle(cleanTitleHero) }
                            if (first != null && first.url.isNotBlank()) {
                                currentPlayLabel = first.label
                                currentPlayUrl = first.url
                                viewModel.savePlayback(
                                    com.yunqi.video.app.native.data.HistoryItem(
                                        id = "",
                                        title = "$cleanTitleHero · ${first.label}",
                                        seriesTitle = cleanTitleHero,
                                        episode = first.label,
                                        sourceUrl = first.url,
                                        platform = effectivePlatform,
                                        cover = first.cover.ifBlank { coverHero },
                                        playCount = 1,
                                        time = System.currentTimeMillis()
                                    )
                                )
                            }
                            viewModel.reportActivity("PLAY_VIDEO")
                            }
                        } else null,
                    )
                }
            }
            val rawTitle = meta?.title?.ifBlank { initialTitle } ?: initialTitle
            val title = com.yunqi.video.app.native.util.TitleSanitizer.clean(rawTitle)
            if (title.isNotBlank()) {
                item {
                    Column(Modifier.padding(horizontal = 20.dp, vertical = 12.dp)) {
                        Text(title, style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold), color = MaterialTheme.colorScheme.onSurface)
                        val sub = currentPlayLabel
                        if (currentPlayUrl != null && sub.isNotBlank()) {
                            Spacer(Modifier.height(4.dp))
                            Text(
                                "正在播放 · $sub",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.primary
                            )
                        }
                    }
                }
            }

            // 「上一集 / 下一集 / 复制链接」工具行：仅当有剧集时显示
            if (cleanEpisodes.isNotEmpty() && currentPlayUrl != null) {
                item("ep-toolbar") {
                    val curIndex = cleanEpisodes.indexOfFirst { it.url == currentPlayUrl }
                    EpisodeToolbar(
                        canPrev = curIndex > 0,
                        canNext = curIndex >= 0 && curIndex < cleanEpisodes.lastIndex,
                        onPrev = {
                            if (curIndex > 0) {
                                val prev = cleanEpisodes[curIndex - 1]
                                if (prev.url.isNotBlank()) {
                                    currentPlayUrl = prev.url
                                    currentPlayLabel = prev.label
                                    viewModel.savePlayback(
                                        com.yunqi.video.app.native.data.HistoryItem(
                                            id = "", title = "$title · ${prev.label}",
                                            seriesTitle = title, episode = prev.label,
                                            sourceUrl = prev.url, platform = effectivePlatform,
                                            cover = prev.cover.ifBlank { meta?.cover.orEmpty().ifBlank { viewModel.lookupCoverByTitle(title) } },
                                            playCount = 1, time = System.currentTimeMillis()
                                        )
                                    )
                                }
                            }
                        },
                        onNext = {
                            if (curIndex >= 0 && curIndex < cleanEpisodes.lastIndex) {
                                val nxt = cleanEpisodes[curIndex + 1]
                                if (nxt.url.isNotBlank()) {
                                    currentPlayUrl = nxt.url
                                    currentPlayLabel = nxt.label
                                    viewModel.savePlayback(
                                        com.yunqi.video.app.native.data.HistoryItem(
                                            id = "", title = "$title · ${nxt.label}",
                                            seriesTitle = title, episode = nxt.label,
                                            sourceUrl = nxt.url, platform = effectivePlatform,
                                            cover = nxt.cover.ifBlank { meta?.cover.orEmpty().ifBlank { viewModel.lookupCoverByTitle(title) } },
                                            playCount = 1, time = System.currentTimeMillis()
                                        )
                                    )
                                }
                            }
                        },
                        onCopy = {
                            val target = currentPlayUrl.orEmpty()
                            if (target.isNotBlank()) {
                                val cm = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
                                cm?.setPrimaryClip(android.content.ClipData.newPlainText("视频链接", target))
                                viewModel.pushToast("已复制视频链接")
                            }
                        },
                        onDownload = {
                            val activity = context as? android.app.Activity
                            val target = currentPlayUrl.orEmpty()
                            val parsers = viewModel.state.value.settings.parserApis
                            if (activity == null || target.isBlank()) {
                                viewModel.pushToast("当前没有可下载的内容")
                            } else if (parsers.isEmpty()) {
                                viewModel.pushToast("解析线路尚未加载，请稍后再试")
                            } else {
                                val seriesClean = com.yunqi.video.app.native.util.TitleSanitizer.clean(title).ifBlank { title }
                                val coverHere = meta?.cover.orEmpty().ifBlank { viewModel.lookupCoverByTitle(seriesClean) }
                                val cached = com.yunqi.video.app.native.parser.MediaUrlCache.get(target)

                                // 用户的本意是"下载",不应该被偷偷启动播放器。
                                // 缓存没命中时,VideoDownloader 自己会调 ParserSniffer 后台嗅探(隐藏 WebView,不会发声音/不出现在 UI),
                                // 用户得到的体验是:点完下载按钮 → toast → 几秒后任务进入"下载中"状态。
                                com.yunqi.video.app.native.download.VideoDownloader.enqueue(
                                    activity = activity,
                                    sourceUrl = target,
                                    title = if (currentPlayLabel.isNotBlank()) "$seriesClean · $currentPlayLabel" else seriesClean,
                                    seriesTitle = seriesClean,
                                    episode = currentPlayLabel,
                                    cover = coverHere,
                                    platform = effectivePlatform,
                                    parsers = parsers
                                )
                                if (cached.isNullOrBlank()) {
                                    viewModel.pushToast("已加入下载，正在后台解析…")
                                } else {
                                    viewModel.pushToast("已加入下载，可到「我的下载」查看进度")
                                }
                                viewModel.reportActivity("DOWNLOAD_VIDEO")
                            }
                        }
                    )
                }
            }

            val ep = episodesResult
            if (loadingEpisodes) {
                item { Box(Modifier.fillMaxWidth().height(160.dp)) { LoadingState("正在加载剧集…") } }
            } else if (cleanEpisodes.isNotEmpty()) {
                item("ep-header") { SectionHeader("剧集 · 共 ${cleanEpisodes.size} 集") }
                val rowsBy5 = cleanEpisodes.chunked(5)
                items(rowsBy5.size) { rowIndex ->
                    val row = rowsBy5[rowIndex]
                    Row(
                        Modifier.padding(horizontal = 20.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        for (epi in row) {
                            EpisodeCell(
                                ep = epi,
                                modifier = Modifier.weight(1f),
                                selected = epi.url == currentPlayUrl,
                                onClick = {
                                    // 点剧集就在上面的 EmbeddedPlayer 里换 url，不跳全屏
                                    if (epi.url.isNotBlank()) {
                                        currentPlayLabel = epi.label
                                        val coverHere = epi.cover.ifBlank { meta?.cover.orEmpty().ifBlank { viewModel.lookupCoverByTitle(title) } }
                                        viewModel.savePlayback(
                                            com.yunqi.video.app.native.data.HistoryItem(
                                                id = "",
                                                title = "$title · ${epi.label}",
                                                seriesTitle = title,
                                                episode = epi.label,
                                                sourceUrl = epi.url,
                                                platform = effectivePlatform,
                                                cover = coverHere,
                                                playCount = 1,
                                                time = System.currentTimeMillis()
                                            )
                                        )
                                        viewModel.reportActivity("PLAY_VIDEO")
                                        currentPlayUrl = epi.url
                                    }
                                }
                            )
                        }
                        repeat(5 - row.size) { Spacer(Modifier.weight(1f)) }
                    }
                    Spacer(Modifier.height(8.dp))
                }
            } else if (ep != null && ep.message.isNotBlank()) {
                item {
                    Text(
                        friendlyEpisodeMessage(ep.message),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(20.dp)
                    )
                }
            }
        }
    }
}

private fun platformLabel(platform: String): String = when (platform) {
    "tencent" -> "腾讯视频"
    "bilibili" -> "哔哩哔哩"
    "iqiyi" -> "爱奇艺"
    "youku" -> "优酷"
    "mgtv" -> "芒果TV"
    else -> platform
}

@Composable
private fun TopBar(
    onBack: () -> Unit,
    favorited: Boolean = false,
    onFavorite: () -> Unit = {},
    followed: Boolean = false,
    onFollow: () -> Unit = {},
    onShare: () -> Unit = {}
) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, null) }
        Text("详情", style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.SemiBold), color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.padding(horizontal = 4.dp))
        Spacer(Modifier.weight(1f))
        IconButton(onClick = onFollow) {
            Icon(
                if (followed) Icons.Outlined.Bookmark else Icons.Outlined.BookmarkBorder,
                contentDescription = if (followed) "已追更" else "追更",
                tint = if (followed) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface
            )
        }
        IconButton(onClick = onFavorite) {
            Icon(
                if (favorited) Icons.Outlined.Favorite else Icons.Outlined.FavoriteBorder,
                contentDescription = if (favorited) "已收藏" else "收藏",
                tint = if (favorited) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface
            )
        }
        IconButton(onClick = onShare) {
            Icon(Icons.Outlined.Share, contentDescription = "分享", tint = MaterialTheme.colorScheme.onSurface)
        }
    }
}

@Composable
private fun Hero(
    meta: VideoMeta?,
    fallbackTitle: String,
    statusMessage: String?,
    onPlay: (() -> Unit)?,
) {
    Box(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp, vertical = 8.dp)
            .aspectRatio(16f / 9f)
            .clip(RoundedCornerShape(16.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant)
    ) {
        val cover = meta?.cover.orEmpty()
        if (cover.isNotBlank()) {
            AsyncImage(
                model = cover,
                contentDescription = meta?.title,
                modifier = Modifier.fillMaxSize(),
                contentScale = androidx.compose.ui.layout.ContentScale.Crop
            )
        } else {
            Box(
                Modifier.fillMaxSize().background(
                    Brush.linearGradient(
                        listOf(
                            MaterialTheme.colorScheme.primary.copy(alpha = 0.30f),
                            MaterialTheme.colorScheme.primary.copy(alpha = 0.05f)
                        )
                    )
                )
            )
        }
        Box(
            Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        0f to Color.Transparent,
                        0.6f to Color.Transparent,
                        1f to Color.Black.copy(alpha = 0.55f)
                    )
                )
        )
        if (onPlay != null) {
            Box(
                Modifier
                    .align(Alignment.Center)
                    .size(60.dp)
                    .clip(RoundedCornerShape(50))
                    .background(Color.White.copy(alpha = 0.92f))
                    .clickable { onPlay() },
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    Icons.Outlined.PlayArrow,
                    null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(36.dp),
                )
            }
        } else if (statusMessage != null) {
            Column(
                Modifier
                    .align(Alignment.Center)
                    .padding(horizontal = 24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    statusMessage,
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                    color = Color.White,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                if (!statusMessage.startsWith("正在")) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "仅提供已匹配的官方页面播放",
                        style = MaterialTheme.typography.bodySmall,
                        color = Color.White.copy(alpha = 0.76f),
                    )
                }
            }
        }
        // 不再在海报底部叠 meta.title（脏后缀）；标题展示在卡片下方 Column 里
    }
}

@Composable
private fun EpisodeCell(ep: Episode, modifier: Modifier, selected: Boolean = false, onClick: () -> Unit) {
    val bg = if (selected) MaterialTheme.colorScheme.primary.copy(alpha = 0.16f) else MaterialTheme.colorScheme.surface
    val fg = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface
    Box(
        modifier
            .aspectRatio(1.6f)
            .clip(RoundedCornerShape(8.dp))
            .background(bg)
            .clickable { onClick() },
        contentAlignment = Alignment.Center
    ) {
        Text(
            ep.label,
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
            color = fg,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

/**
 * 集数清洗：
 *  - 按 url 去重（解析站经常返回同一集的 N 个加密参数版本）
 *  - 按 episodeNumber 排序
 *  - 去掉非正片：episode 文本含「片头/片尾/PV/预告/二次创作/番外」等
 *  - 截断到 totalEpisodes（避免「141 集的剧出现 142, 143...」越界）
 */
private fun sanitizeEpisodes(result: EpisodesResult?): List<Episode> {
    if (result == null || !result.ok || result.items.isEmpty()) return emptyList()
    val nonContent = Regex("(片头|片尾|预告|花絮|二次创作|番外|PV|MV|主题曲|彩蛋|抢先看|看点)", RegexOption.IGNORE_CASE)
    val seen = HashSet<String>()
    val cleaned = result.items
        .asSequence()
        .filter { it.url.isNotBlank() }
        .filter { seen.add(it.url) }
        .filter { ep ->
            val label = (ep.episode + " " + ep.title).trim()
            label.isBlank() || !nonContent.containsMatchIn(label)
        }
        .sortedBy { if (it.episodeNumber > 0) it.episodeNumber else Int.MAX_VALUE }
        .toList()
    val limit = if (result.total in 1..2000) result.total else cleaned.size
    return cleaned.take(limit)
}


/** 把后端的英文 episode 错误消息转成中文。 */
private fun friendlyEpisodeMessage(raw: String): String = when {
    raw.contains("No episodes found", ignoreCase = true) -> "没有找到剧集，可能是单片或解析站没收录。直接点上方播放按钮试试。"
    raw.contains("not supported yet", ignoreCase = true) -> "该平台暂不支持剧集查询"
    raw.contains("title", ignoreCase = true) && raw.contains("empty", ignoreCase = true) -> "片名为空，无法搜索剧集"
    raw.length > 80 -> "拉取剧集失败，可稍后再试"
    else -> raw
}


/**
 * 从 sourceUrl 反推平台代号。历史 / 收藏里 platform 字段可能不可信，url 才是权威。
 */
private fun inferPlatformFromUrl(url: String): String {
    val u = url.lowercase()
    return when {
        "v.qq.com" in u || "qq.com/x/" in u -> "tencent"
        "bilibili.com" in u || "b23.tv" in u -> "bilibili"
        "iqiyi.com" in u -> "iqiyi"
        "youku.com" in u -> "youku"
        "mgtv.com" in u -> "mgtv"
        else -> ""
    }
}


@Composable
private fun EpisodeToolbar(
    canPrev: Boolean,
    canNext: Boolean,
    onPrev: () -> Unit,
    onNext: () -> Unit,
    onCopy: () -> Unit,
    onDownload: () -> Unit
) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        ToolbarButton(
            text = "上一集",
            enabled = canPrev,
            modifier = Modifier.weight(1f),
            onClick = onPrev
        )
        ToolbarButton(
            text = "下一集",
            enabled = canNext,
            modifier = Modifier.weight(1f),
            onClick = onNext
        )
        ToolbarButton(
            text = "复制链接",
            enabled = true,
            modifier = Modifier.weight(1f),
            onClick = onCopy
        )
        ToolbarButton(
            text = "下载本集",
            enabled = true,
            modifier = Modifier.weight(1f),
            onClick = onDownload,
            primary = true
        )
    }
}

@Composable
private fun ToolbarButton(
    text: String,
    enabled: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
    primary: Boolean = false
) {
    Box(
        modifier
            .clip(RoundedCornerShape(10.dp))
            .background(
                if (primary) MaterialTheme.colorScheme.primary.copy(alpha = 0.14f)
                else MaterialTheme.colorScheme.surface
            )
            .clickable(enabled = enabled) { onClick() }
            .padding(vertical = 10.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text,
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
            color = when {
                !enabled -> MaterialTheme.colorScheme.onSurfaceVariant
                primary -> MaterialTheme.colorScheme.primary
                else -> MaterialTheme.colorScheme.onSurface
            }
        )
    }
}
