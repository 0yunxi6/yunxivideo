package com.yunqi.video.app.native.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Icon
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import coil.compose.SubcomposeAsyncImage
import androidx.compose.ui.graphics.graphicsLayer
import com.yunqi.video.app.native.data.HistoryItem
import com.yunqi.video.app.native.data.HotRankItem
import com.yunqi.video.app.native.ui.AppViewModel

/**
 * 首页：顶部分类 Tab + 内容流（不再用 LazyVerticalGrid 嵌 LazyRow，
 * 改用 LazyColumn + 每行 3 列 Row 自己拼，避免 vivo Android 16 上的 Compose IntStack -2 崩溃）。
 */
@Composable
fun HomeScreen(
    viewModel: AppViewModel,
    onSearch: () -> Unit,
    onPlayHistory: (HistoryItem) -> Unit,
    onOpenHot: (HotRankItem) -> Unit
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val categories = state.hotRanks?.categories.orEmpty()
    val tabs = remember(categories) {
        buildList {
            add("recommend" to "推荐")
            addAll(categories.map { (it.key.ifBlank { it.name }) to it.name })
        }
    }
    var selected by remember { mutableStateOf("recommend") }

    val items: List<HotRankItem> = remember(selected, state.hotRanks, state.hotBroadcasts) {
        val raw: List<HotRankItem> = if (selected == "recommend") {
            (state.hotBroadcasts?.items.orEmpty()) + (categories.firstOrNull()?.items.orEmpty())
        } else {
            categories.firstOrNull { it.key == selected || it.name == selected }?.items.orEmpty()
        }
        raw.distinctBy { (it.url.ifBlank { it.id }) + "|" + it.title }
    }
    val rows = remember(items) { items.drop(1).chunked(3) }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        TopHeader(username = state.me?.username, onSearch = onSearch)
        if (tabs.size > 1) {
            CategoryTabs(tabs = tabs, selected = selected, onSelect = { selected = it })
        }
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            items.firstOrNull()?.let { featured ->
                item("featured-${featured.id}") {
                    FeaturedItem(featured, onClick = { onOpenHot(featured) })
                }
            }
            // 「继续观看」并入历史 tab 不在首页重复
            // 网格：每 3 项一行（Row）。给 row 加 stable key，避免每次重组都重画
            items(
                count = rows.size,
                key = { rowIndex ->
                    val firstUrl = rows[rowIndex].firstOrNull()?.url
                    if (!firstUrl.isNullOrBlank()) "row-$rowIndex-$firstUrl" else "row-$rowIndex"
                }
            ) { rowIndex ->
                val row = rows[rowIndex]
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    for (cell in row) {
                        Box(Modifier.weight(1f)) {
                            PosterCellGrid(cell, onClick = { onOpenHot(cell) })
                        }
                    }
                    repeat(3 - row.size) {
                        Box(Modifier.weight(1f))
                    }
                }
            }
            if (items.isEmpty()) {
                item("empty") {
                    Box(Modifier.fillMaxWidth().height(280.dp), contentAlignment = Alignment.Center) {
                        if (state.loading && state.hotRanks == null) {
                            SkeletonGrid()
                        } else {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(
                                    "暂无内容",
                                    style = MaterialTheme.typography.titleMedium,
                                    color = MaterialTheme.colorScheme.onSurface
                                )
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    "服务器暂时没有返回数据，可点击下方重试",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                                Spacer(Modifier.height(14.dp))
                                Box(
                                    Modifier
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(MaterialTheme.colorScheme.primary)
                                        .clickable { viewModel.refreshHome() }
                                        .padding(horizontal = 18.dp, vertical = 10.dp)
                                ) {
                                    Text(
                                        "重新加载",
                                        style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold),
                                        color = MaterialTheme.colorScheme.onPrimary
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TopHeader(username: String?, onSearch: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(
                    "云栖视频",
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                    color = MaterialTheme.colorScheme.onBackground
                )
                if (!username.isNullOrBlank()) {
                    Text(
                        "你好，$username",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant)
                .clickable { onSearch() }
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(Icons.Outlined.Search, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.width(8.dp))
            Text(
                "粘贴视频链接或搜索内容",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
}

@Composable
private fun CategoryTabs(
    tabs: List<Pair<String, String>>,
    selected: String,
    onSelect: (String) -> Unit
) {
    LazyRow(
        Modifier.fillMaxWidth().padding(vertical = 4.dp),
        contentPadding = PaddingValues(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        items(tabs) { (key, label) ->
            val isSelected = key == selected
            Column(
                Modifier.clickable { onSelect(key) }.padding(horizontal = 12.dp, vertical = 7.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(label, style = MaterialTheme.typography.labelMedium.copy(fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal), color = if (isSelected) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(5.dp))
                Box(Modifier.width(18.dp).height(2.dp).background(if (isSelected) MaterialTheme.colorScheme.primary else Color.Transparent))
            }
        }
    }
    Spacer(Modifier.height(8.dp))
}

@Composable
private fun FeaturedItem(item: HotRankItem, onClick: () -> Unit) {
    Box(
        Modifier
            .fillMaxWidth()
            .aspectRatio(16f / 9f)
            .clip(RoundedCornerShape(8.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .clickable { onClick() }
    ) {
        if (item.cover.isNotBlank()) {
            SubcomposeAsyncImage(
                model = item.cover,
                contentDescription = item.title,
                modifier = Modifier.fillMaxSize(),
                contentScale = androidx.compose.ui.layout.ContentScale.Crop,
                loading = { FeaturedPosterFallback(item.title) },
                error = { FeaturedPosterFallback(item.title) },
                success = { state ->
                    Box(Modifier.fillMaxSize()) {
                        Image(
                            painter = state.painter,
                            contentDescription = null,
                            modifier = Modifier.fillMaxSize().graphicsLayer(alpha = .24f),
                            contentScale = androidx.compose.ui.layout.ContentScale.Crop
                        )
                        Image(
                            painter = state.painter,
                            contentDescription = null,
                            modifier = Modifier
                                .fillMaxHeight(.92f)
                                .fillMaxWidth(.54f)
                                .align(Alignment.CenterEnd)
                                .padding(end = 8.dp),
                            contentScale = androidx.compose.ui.layout.ContentScale.Fit
                        )
                    }
                }
            )
        } else {
            FeaturedPosterFallback(item.title)
        }
        Column(Modifier.align(Alignment.CenterStart).fillMaxWidth(.48f).padding(start = 16.dp)) {
            Text(item.title, color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (item.subtitle.isNotBlank()) {
                Spacer(Modifier.height(5.dp))
                Text(item.subtitle, color = Color.White.copy(alpha = .68f), style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun FeaturedPosterFallback(title: String) {
    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier
                .align(Alignment.CenterEnd)
                .padding(end = 18.dp)
                .fillMaxHeight(.78f)
                .fillMaxWidth(.34f)
                .clip(RoundedCornerShape(6.dp))
                .background(MaterialTheme.colorScheme.surface)
        )
        Text(
            title.take(2),
            modifier = Modifier.align(Alignment.CenterEnd).padding(end = 34.dp),
            color = MaterialTheme.colorScheme.primary.copy(alpha = .76f),
            style = MaterialTheme.typography.headlineLarge,
            fontWeight = FontWeight.Bold
        )
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
        color = MaterialTheme.colorScheme.onSurface
    )
}

@Composable
private fun ContinueCard(item: HistoryItem, onClick: () -> Unit) {
    val progress = if (item.durationSeconds > 0) (item.positionSeconds.toFloat() / item.durationSeconds).coerceIn(0f, 1f) else 0f
    val cleanTitle = remember(item.seriesTitle, item.title, item.episode) {
        com.yunqi.video.app.native.util.TitleSanitizer.clean(item.seriesTitle.ifBlank { item.title })
            .ifBlank { item.episode.ifBlank { "未命名" } }
    }
    Column(
        Modifier
            .width(220.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable { onClick() }
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(10.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant)
        ) {
            val hasCover = item.cover.isNotBlank()
            if (hasCover) {
                AsyncImage(
                    model = item.cover,
                    contentDescription = cleanTitle,
                    modifier = Modifier.fillMaxSize(),
                    contentScale = androidx.compose.ui.layout.ContentScale.Crop
                )
                // 渐变只在有图时画，否则会把字遮住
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
            }
            // 中央播放图标：背景半透明，无图时也能看清
            Box(
                Modifier
                    .align(Alignment.Center)
                    .clip(RoundedCornerShape(50))
                    .background(
                        if (hasCover) Color.Black.copy(alpha = 0.55f)
                        else MaterialTheme.colorScheme.primary.copy(alpha = 0.18f)
                    )
                    .padding(8.dp)
            ) {
                Icon(
                    Icons.Outlined.PlayArrow,
                    null,
                    tint = if (hasCover) Color.White else MaterialTheme.colorScheme.primary
                )
            }
            if (item.episode.isNotBlank()) {
                Text(
                    item.episode,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (hasCover) Color.White else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.align(Alignment.BottomStart).padding(start = 10.dp, bottom = 8.dp)
                )
            }
            if (progress > 0) {
                Box(
                    Modifier
                        .fillMaxWidth(progress)
                        .height(3.dp)
                        .background(MaterialTheme.colorScheme.primary)
                        .align(Alignment.BottomStart)
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            cleanTitle,
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
private fun PosterCellGrid(item: HotRankItem, onClick: () -> Unit) {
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
            if (item.cover.isNotBlank()) {
                SubcomposeAsyncImage(
                    model = item.cover,
                    contentDescription = item.title,
                    modifier = Modifier.fillMaxSize(),
                    contentScale = androidx.compose.ui.layout.ContentScale.Crop,
                    loading = {
                        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceVariant))
                    },
                    error = {
                        Box(
                            Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceVariant),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                item.title.take(4),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.titleMedium,
                                maxLines = 2
                            )
                        }
                    }
                )
            }
            // 右上角徽标：内缩 8dp 离开圆角范围，避免文字被切掉
            val tag = when {
                item.heat.isNotBlank() -> item.heat
                item.rank in 1..99 -> "#${item.rank}"
                else -> ""
            }
            if (tag.isNotBlank()) {
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .padding(top = 8.dp, end = 8.dp)
                        .clip(RoundedCornerShape(4.dp))
                        .background(Color.Black.copy(alpha = 0.55f))
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Text(tag, color = Color.White, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            item.title,
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Medium),
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
        if (item.subtitle.isNotBlank()) {
            Text(
                item.subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
private fun SkeletonGrid() {
    Column(Modifier.fillMaxWidth()) {
        repeat(3) {
            Row(Modifier.fillMaxWidth().padding(bottom = 14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                repeat(3) {
                    Box(
                        Modifier
                            .weight(1f)
                            .aspectRatio(0.7f)
                            .clip(RoundedCornerShape(8.dp))
                            .background(MaterialTheme.colorScheme.surfaceVariant)
                    )
                }
            }
        }
    }
}
