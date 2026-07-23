package com.yunqi.video.app.native.ui.search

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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.ContentPaste
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.yunqi.video.app.native.data.Candidate
import com.yunqi.video.app.native.data.FindResult
import com.yunqi.video.app.native.data.HotRankItem
import com.yunqi.video.app.native.ui.AppViewModel
import com.yunqi.video.app.native.ui.components.LoadingState
import com.yunqi.video.app.native.ui.components.PrimaryButton
import com.yunqi.video.app.native.ui.components.SectionHeader
import com.yunqi.video.app.native.util.TitleSanitizer
import kotlinx.coroutines.launch

/**
 * 搜索页：粘贴链接秒开，或片名搜索（候选展示成"片"卡片，点进详情选集）。
 */
@Composable
fun SearchScreen(
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onSubmitDirect: (target: String, title: String, platform: String) -> Unit,
    onPickCandidate: (Candidate, platform: String) -> Unit
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    var query by remember { mutableStateOf("") }
    var platform by remember { mutableStateOf("") } // "" = 全部，tencent / bilibili
    var loading by remember { mutableStateOf(false) }
    var lastResult by remember { mutableStateOf<FindResult?>(null) }
    val clipboard = LocalClipboardManager.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    fun submit() {
        val text = query.trim()
        if (text.isEmpty()) return
        if (text.startsWith("http://") || text.startsWith("https://")) {
            // 直接是链接 → 直奔详情；platform 用启发式
            val plat = guessPlatform(text, platform)
            onSubmitDirect(text, "", plat)
            return
        }
        // 记一条搜索历史（最多 10 条）
        com.yunqi.video.app.native.data.Prefs.get(context).pushSearchHistory(text)
        loading = true
        scope.launch {
            viewModel.searchKeyword(text, platform)
                .onSuccess { result ->
                    loading = false
                    lastResult = result
                }
                .onFailure {
                    loading = false
                    lastResult = FindResult(false, "", text, "", "", "", emptyList(), it.message ?: "搜索失败")
                }
        }
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        TopBar(onBack = onBack)
        Column(Modifier.padding(horizontal = 20.dp)) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text("粘贴视频链接 / 搜索片名") },
                singleLine = true,
                trailingIcon = {
                    IconButton(onClick = {
                        val pasted = clipboard.getText()?.text.orEmpty()
                        if (pasted.isNotBlank()) query = pasted
                    }) { Icon(Icons.Outlined.ContentPaste, null) }
                },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { submit() }),
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = MaterialTheme.colorScheme.primary,
                    unfocusedBorderColor = MaterialTheme.colorScheme.outline
                )
            )
            Spacer(Modifier.height(10.dp))
            androidx.compose.foundation.lazy.LazyRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                contentPadding = PaddingValues(horizontal = 0.dp)
            ) {
                items(listOf(
                    "" to "全部", "tencent" to "腾讯视频", "bilibili" to "哔哩哔哩",
                    "iqiyi" to "爱奇艺", "youku" to "优酷", "mgtv" to "芒果TV"
                )) { (key, label) ->
                    PlatformChip(label, selected = platform == key, onClick = { platform = key })
                }
            }
            Spacer(Modifier.height(12.dp))
            PrimaryButton(
                text = "搜索",
                onClick = ::submit,
                enabled = query.isNotBlank() && !loading,
                modifier = Modifier.fillMaxWidth()
            )
        }
        Spacer(Modifier.height(16.dp))

        if (loading) {
            LoadingState("正在搜索片名…")
        } else if (lastResult != null) {
            // 把搜到的所有"集"按 series 名归并为一张"片"卡，然后给每张卡找一张封面
            val cards = remember(lastResult, state.hotRanks, state.hotBroadcasts) {
                val raw = groupSeriesCards(lastResult!!, viewModel)
                val sortKey = com.yunqi.video.app.native.data.Prefs.get(context).defaultSort
                when (sortKey) {
                    "time" -> raw // 后端默认就是按返回顺序（接近"最新更新"），保持不动
                    "episode" -> raw.sortedByDescending { it.sortEpisodes }
                    else -> raw.sortedByDescending { it.sortHot }
                }
            }
            CandidatesGrid(cards, query, lastResult!!.message, onPick = { card ->
                // URL 有官方域名时直接识别；普通片库 id 保持自动匹配。
                val plat = card.firstCandidate.platform.ifBlank {
                    guessPlatform(card.firstCandidate.url, platform)
                }
                onPickCandidate(card.firstCandidate, plat)
            })
        } else {
            // 默认推荐：先显示最近搜索，再展示热榜分类
            val recentTerms = remember { com.yunqi.video.app.native.data.Prefs.get(context).searchHistory }
            if (recentTerms.isNotEmpty()) {
                RecentSearchChips(
                    terms = recentTerms,
                    onPick = { term ->
                        query = term
                        submit()
                    },
                    onClear = {
                        com.yunqi.video.app.native.data.Prefs.get(context).clearSearchHistory()
                        // 触发一次重组：用一个新的 lastResult=null 不够，换成清掉后强刷
                        // 这里的 chips 通过 remember 缓存，简单起见让用户重进搜索页才看不到——
                        // 但为了即时反馈：把 query 重置即可触发顶层重组
                        query = ""
                    }
                )
                Spacer(Modifier.height(12.dp))
            }
            val firstCategory = state.hotRanks?.categories?.firstOrNull()
            if (firstCategory != null) {
                SectionHeader(firstCategory.name)
                CandidatesGrid(
                    cards = firstCategory.items.map { hot ->
                        SeriesCard(
                            title = TitleSanitizer.clean(hot.title).ifBlank { hot.title },
                            cover = hot.cover,
                            subtitle = hot.subtitle.ifBlank { hot.heat },
                            firstCandidate = Candidate(
                                url = hot.url, title = hot.title, episode = "",
                                cover = hot.cover, source = "", platform = hot.platform
                            )
                        )
                    },
                    queryText = "",
                    fallbackMessage = "",
                    onPick = { card ->
                        val plat = guessPlatform(card.firstCandidate.url, platform)
                        onPickCandidate(card.firstCandidate, plat)
                    }
                )
            }
        }
    }
}

@Composable
private fun TopBar(onBack: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, null) }
        Text(
            "搜索",
            style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.SemiBold),
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.padding(horizontal = 4.dp)
        )
    }
}

@Composable
private fun PlatformChip(label: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) MaterialTheme.colorScheme.primary.copy(alpha = 0.12f) else MaterialTheme.colorScheme.surfaceVariant)
            .clickable { onClick() }
            .padding(horizontal = 12.dp, vertical = 6.dp)
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelMedium,
            color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal
        )
    }
}

/** 最近搜索词条，用 LazyRow 横滑展示。点击触发 onPick。 */
@Composable
private fun RecentSearchChips(
    terms: List<String>,
    onPick: (String) -> Unit,
    onClear: () -> Unit
) {
    Column(Modifier.padding(horizontal = 20.dp)) {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                "最近搜索",
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.padding(vertical = 4.dp)
            )
            Spacer(Modifier.weight(1f))
            Text(
                "清空",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .clickable { onClear() }
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            )
        }
        Spacer(Modifier.height(6.dp))
        androidx.compose.foundation.lazy.LazyRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items(terms) { term ->
                Box(
                    Modifier
                        .clip(RoundedCornerShape(20.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .clickable { onPick(term) }
                        .padding(horizontal = 14.dp, vertical = 8.dp)
                ) {
                    Text(
                        term,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}

/** 一张"片"卡（聚合后的搜索结果，不再展示一集一行）。 */
private data class SeriesCard(
    val title: String,
    val cover: String,
    val subtitle: String,
    val firstCandidate: Candidate,
    val sortHot: Int = 0,
    val sortEpisodes: Int = 0
)

/**
 * 把候选 Candidate 列表按 series 归并：
 *  - 用 TitleSanitizer 清洗后的片名做 key
 *  - 第一个出现的 candidate 留下作为详情页入口（一般是第 1 集）
 *  - cover 优先来自 candidate.cover，没有则用同名 hot 条目的 cover
 */
private fun groupSeriesCards(result: FindResult, viewModel: AppViewModel): List<SeriesCard> {
    if (!result.ok || result.candidates.isEmpty()) return emptyList()
    val queryKey = TitleSanitizer.clean(result.title).ifBlank { result.title.trim() }
    // 每张卡的 key = 平台 + cleanedTitle，让同名跨平台都能各自展示
    val groups = LinkedHashMap<String, MutableList<Candidate>>()
    for (c in result.candidates) {
        val rawTitle = c.title.ifBlank { "" }
        val cleanedRaw = TitleSanitizer.clean(rawTitle)
            .replace(Regex("[\\s·\\-]+第\\s*\\d+\\s*集.*$"), "")
            .replace(Regex("第\\s*\\d+\\s*集.*$"), "")
            .trim()
        val cleaned = if (cleanedRaw.length < 2 || cleanedRaw.matches(Regex("\\d+"))) {
            queryKey.ifBlank { cleanedRaw.ifBlank { c.url } }
        } else {
            cleanedRaw
        }
        val plat = c.platform.ifBlank { guessPlatform(c.url, result.platform) }
        // 同一个 (platform, cleanedTitle) 才合并；不同 platform 各自一张卡
        val key = "$plat|$cleaned"
        groups.getOrPut(key) { mutableListOf() }.add(c)
    }
    val cards = groups.map { (key, list) ->
        val cleaned = key.substringAfter('|')
        val first = list.first()
        val cover = list.firstNotNullOfOrNull { c -> c.cover.takeIf { it.isNotBlank() } }
            ?: viewModel.lookupCoverByTitle(cleaned)
        val entryUrl = stripEpisodeFromUrl(first.url)
        val entry = first.copy(url = entryUrl, title = cleaned, episode = "")
        SeriesCard(
            title = cleaned,
            cover = cover,
            subtitle = platformBadge(first.platform.ifBlank {
                guessPlatform(first.url, result.platform)
            }),
            firstCandidate = entry,
            // candidates 数量约等于"集数维度"，hot 维度先用 score（候选越多越热）
            sortHot = list.size,
            sortEpisodes = list.size
        )
    }
    return cards
}

/** 给搜索卡片右下角显示一个平台标签（让用户知道这是哪家的）。 */
private fun platformBadge(platform: String): String = when (platform) {
    "tencent" -> "腾讯视频"
    "bilibili" -> "哔哩哔哩"
    "iqiyi" -> "爱奇艺"
    "youku" -> "优酷"
    "mgtv" -> "芒果TV"
    else -> "自动匹配官方平台"
}

/**
 * 把腾讯视频单集 URL 还原为封面页。
 *  - https://v.qq.com/x/cover/{cid}/{vid}.html  →  https://v.qq.com/x/cover/{cid}.html
 *  - https://v.qq.com/x/page/{vid}.html        →  原样（没法回封面）
 *  - bilibili 链接保持原样
 *  - 其它链接保持原样
 */
private fun stripEpisodeFromUrl(url: String): String {
    if (url.isBlank()) return url
    val match = Regex("(https?://v\\.qq\\.com/x/cover/[^/]+)/[^/.?#]+\\.html").find(url)
    return match?.groupValues?.getOrNull(1)?.let { "$it.html" } ?: url
}

/** 优先按 URL 判断真实平台；不行才使用用户明确选择的平台。 */
private fun guessPlatform(url: String, fallback: String): String {
    val u = url.lowercase()
    if (u.contains("bilibili.com")) return "bilibili"
    if (u.contains("v.qq.com")) return "tencent"
    if (u.contains("iqiyi.com")) return "iqiyi"
    if (u.contains("youku.com")) return "youku"
    if (u.contains("mgtv.com")) return "mgtv"
    return fallback
}

@Composable
private fun CandidatesGrid(
    cards: List<SeriesCard>,
    queryText: String,
    fallbackMessage: String,
    onPick: (SeriesCard) -> Unit
) {
    if (cards.isEmpty()) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("没有匹配结果", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface)
            Spacer(Modifier.height(4.dp))
            Text(
                fallbackMessage.ifBlank { "换个关键字或粘贴完整链接试试" },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        return
    }
    val rows = remember(cards) { cards.chunked(3) }
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        if (queryText.isNotBlank()) {
            item("header") {
                Text(
                    "匹配到 ${cards.size} 部影片",
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.padding(horizontal = 4.dp)
                )
            }
        }
        items(rows.size) { rowIndex ->
            val row = rows[rowIndex]
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for (card in row) {
                    Box(Modifier.weight(1f)) {
                        SeriesCardCell(card, onClick = { onPick(card) })
                    }
                }
                repeat(3 - row.size) { Box(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun SeriesCardCell(card: SeriesCard, onClick: () -> Unit) {
    Column(
        Modifier
            .clip(RoundedCornerShape(8.dp))
            .clickable { onClick() }
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(0.7f)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant)
        ) {
            if (card.cover.isNotBlank()) {
                AsyncImage(
                    model = card.cover,
                    contentDescription = card.title,
                    modifier = Modifier.fillMaxSize(),
                    contentScale = androidx.compose.ui.layout.ContentScale.Crop
                )
            } else {
                Box(
                    Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        card.title.take(2),
                        style = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Bold),
                        color = MaterialTheme.colorScheme.primary.copy(alpha = 0.55f)
                    )
                }
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            card.title,
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Medium),
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
        if (card.subtitle.isNotBlank()) {
            Text(
                card.subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

/** 把后端的 traceId / 500 错误转成对用户友好的提示。 */
private fun friendlyMessage(raw: String): String {
    if (raw.isBlank()) return "换个关键字或粘贴完整链接试试"
    if (raw.contains("INTERNAL_ERROR") || raw.contains("HTTP 500")) return "服务器暂时无法搜索，稍后再试或粘贴完整视频链接"
    if (raw.contains("HTTP 401")) return "登录已过期，请重新登录"
    if (raw.contains("HTTP 429")) return "请求太频繁，稍后再试"
    if (raw.length > 80) return "搜索失败，请稍后再试"
    return raw
}
