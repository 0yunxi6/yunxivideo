package com.yunqi.video.app.native.follow

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import com.yunqi.video.app.R
import com.yunqi.video.app.native.data.FollowItem
import com.yunqi.video.app.native.data.FollowStore
import com.yunqi.video.app.native.data.Repository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * 追更调度中心（应用全局单例）。
 *
 * 职责：
 *  1. 维护追更列表 [followsFlow]（持久化到 SP）
 *  2. 启动后台扫描：调 Repository.episodes 拉每部剧最新集数，对比记录，发现新集就发通知
 *  3. 用户点开"我的追更"后，进入某部剧时自动 markSeen 清掉红角标
 *
 * 扫描节流：同一部剧 30 分钟内不重复扫，避免每次启动 app 都打 N 个请求。
 */
object FollowManager {

    private const val CHANNEL_ID = "yunqi_follow_updates"
    private const val CHANNEL_NAME = "追更提醒"
    private const val SCAN_THROTTLE_MS = 30L * 60 * 1000 // 30 分钟

    private val mutex = Mutex()
    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    private val _follows = MutableStateFlow<List<FollowItem>>(emptyList())
    val followsFlow: StateFlow<List<FollowItem>> = _follows.asStateFlow()

    @Volatile private var initialized = false

    fun init(context: Context) {
        if (initialized) return
        initialized = true
        ensureChannel(context)
        _follows.value = FollowStore.get(context).loadAll()
    }

    /** 当前 sourceUrl 是否已加入追更。给详情页"追更"按钮判定状态用。 */
    fun isFollowed(sourceUrl: String): Boolean =
        _follows.value.any { it.sourceUrl == sourceUrl }

    /**
     * 加入追更。currentTotal 是当前剧已知的集数（用户加入时已经看到的）。
     */
    fun follow(
        context: Context,
        sourceUrl: String,
        title: String,
        seriesTitle: String,
        cover: String,
        platform: String,
        currentTotal: Int
    ) {
        if (sourceUrl.isBlank()) return
        update(context) { list ->
            if (list.any { it.sourceUrl == sourceUrl }) return@update list
            val newItem = FollowItem(
                sourceUrl = sourceUrl,
                title = title,
                seriesTitle = seriesTitle,
                cover = cover,
                platform = platform,
                lastSeenTotal = currentTotal,
                latestTotal = currentTotal,
                hasUpdate = false,
                createdAt = System.currentTimeMillis()
            )
            listOf(newItem) + list
        }
    }

    fun unfollow(context: Context, sourceUrl: String) {
        update(context) { list -> list.filterNot { it.sourceUrl == sourceUrl } }
    }

    /**
     * 用户进入某部追更剧的详情页时调用，把 lastSeenTotal 拉齐到 latestTotal,
     * hasUpdate 清掉。
     */
    fun markSeen(context: Context, sourceUrl: String) {
        update(context) { list ->
            list.map {
                if (it.sourceUrl == sourceUrl)
                    it.copy(lastSeenTotal = it.latestTotal.coerceAtLeast(it.lastSeenTotal), hasUpdate = false)
                else it
            }
        }
    }

    /**
     * 启动后台扫描所有追更剧的最新集数。
     * 节流：同一部剧 30 分钟内不重复扫。
     */
    fun scanForUpdates(context: Context) {
        scope.launch {
            val now = System.currentTimeMillis()
            val current = _follows.value
            val needsScan = current.filter { now - it.lastCheckAt > SCAN_THROTTLE_MS }
            if (needsScan.isEmpty()) return@launch

            val updates = mutableListOf<Pair<FollowItem, Int>>() // (item, newTotal)
            for (item in needsScan) {
                runCatching {
                    val res = Repository.episodes(
                        platform = item.platform,
                        title = item.seriesTitle.ifBlank { item.title }
                    ).getOrNull()
                    // 真实可观看集数：过滤掉花絮/预告这种非正片，比 result.total 准
                    val total = countRealEpisodes(res)
                    if (total > 0) updates.add(item to total)
                }
            }

            if (updates.isEmpty()) return@launch

            // 批量更新 SP
            update(context) { list ->
                list.map { item ->
                    val (_, newTotal) = updates.find { it.first.sourceUrl == item.sourceUrl } ?: return@map item
                    val hadUpdate = newTotal > item.lastSeenTotal
                    item.copy(
                        latestTotal = newTotal,
                        hasUpdate = hadUpdate,
                        lastCheckAt = now
                    )
                }
            }

            // 发通知：对每部"新增了集数"的剧发一条
            for ((origItem, newTotal) in updates) {
                if (newTotal > origItem.lastSeenTotal && newTotal > origItem.latestTotal) {
                    val newCount = newTotal - origItem.lastSeenTotal
                    notifyUpdate(
                        context = context,
                        item = origItem,
                        newTotal = newTotal,
                        newCount = newCount.coerceAtLeast(1)
                    )
                }
            }
        }
    }

    private fun update(context: Context, transform: (List<FollowItem>) -> List<FollowItem>) {
        scope.launch {
            mutex.withLock {
                val newList = transform(_follows.value)
                _follows.value = newList
                FollowStore.get(context).saveAll(newList)
            }
        }
    }

    /**
     * 算这部剧"真实可观看的正片集数"。
     * 过滤掉 episode/title 含「片头/片尾/预告/花絮/二次创作/番外/PV/MV/主题曲/彩蛋/抢先看/看点」的非正片，
     * 然后按 url 去重，结果数即真实集数。和 DetailScreen.sanitizeEpisodes 同一套逻辑。
     */
    private fun countRealEpisodes(res: com.yunqi.video.app.native.data.EpisodesResult?): Int {
        if (res == null || !res.ok || res.items.isEmpty()) return 0
        val nonContent = Regex("(片头|片尾|预告|花絮|二次创作|番外|PV|MV|主题曲|彩蛋|抢先看|看点)", RegexOption.IGNORE_CASE)
        val seen = HashSet<String>()
        val real = res.items
            .asSequence()
            .filter { it.url.isNotBlank() }
            .filter { seen.add(it.url) }
            .filter { ep ->
                val label = (ep.episode + " " + ep.title).trim()
                label.isBlank() || !nonContent.containsMatchIn(label)
            }
            .count()
        // total 在合理范围（1..2000）就用作上限,避免后端返回不准的"看点"算进去
        val limit = if (res.total in 1..2000) res.total else real
        return real.coerceAtMost(limit)
    }

    /* ───── 通知 ───── */

    private fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            CHANNEL_NAME,
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "追更剧集有新一集时提醒"
            enableVibration(true)
        }
        nm.createNotificationChannel(channel)
    }

    private fun notifyUpdate(context: Context, item: FollowItem, newTotal: Int, newCount: Int) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        // 通知点击 → 唤起 App 并带上 sourceUrl，用 yunqi-video://open 协议
        val launchIntent = Intent(Intent.ACTION_VIEW, Uri.parse("yunqi-video://open?sourceUrl=${Uri.encode(item.sourceUrl)}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val pi = PendingIntent.getActivity(
            context,
            item.sourceUrl.hashCode(),
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle("${item.displayName} 更新了")
            .setContentText("已更新到第 $newTotal 集，新增 $newCount 集")
            .setStyle(NotificationCompat.BigTextStyle()
                .bigText("${item.displayName} 已更新到第 $newTotal 集，新增 $newCount 集，点击查看"))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(pi)
        runCatching {
            nm.notify(item.sourceUrl.hashCode(), builder.build())
        }
    }
}
