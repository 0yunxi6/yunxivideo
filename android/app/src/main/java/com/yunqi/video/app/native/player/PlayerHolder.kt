package com.yunqi.video.app.native.player

import android.content.Context
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import com.yunqi.video.app.native.parser.MediaCandidate

/**
 * ExoPlayer 单例持有者。
 *
 * 之所以做单例：DLNA / 投屏 / PiP / 横屏切换需要播放器在多个 Composable 间共享。
 * 使用方负责调用 [release]，比如在 Activity#onDestroy 里。
 */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
object PlayerHolder {

    @Volatile
    private var player: ExoPlayer? = null

    fun get(context: Context): ExoPlayer {
        player?.let { return it }
        return synchronized(this) {
            player ?: create(context, null).also { player = it }
        }
    }

    /** Creates a player whose HTTP stack carries the parser session to every HLS/DASH request. */
    fun create(context: Context, candidate: MediaCandidate?, title: String = ""): ExoPlayer {
        val appContext = context.applicationContext
        val dataSourceFactory = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(30_000)
        candidate?.let {
            dataSourceFactory.setUserAgent(it.userAgent)
            dataSourceFactory.setDefaultRequestProperties(it.playbackHeaders())
        }

        val trackSelector = DefaultTrackSelector(appContext).apply {
            parameters = buildUponParameters()
                .setForceHighestSupportedBitrate(true)
                .setExceedVideoConstraintsIfNecessary(true)
                .build()
        }
        return ExoPlayer.Builder(appContext)
            .setTrackSelector(trackSelector)
            .setMediaSourceFactory(
                DefaultMediaSourceFactory(appContext).setDataSourceFactory(dataSourceFactory)
            )
            .build()
            .apply {
                if (candidate != null) setMediaItem(mediaItem(candidate, title))
            }
    }

    fun setMedia(context: Context, candidate: MediaCandidate, title: String) {
        val ex = get(context)
        ex.setMediaItem(mediaItem(candidate, title))
        ex.prepare()
        ex.playWhenReady = true
    }

    private fun mediaItem(candidate: MediaCandidate, title: String): MediaItem {
        val mime = when {
            candidate.mimeType.contains("mpegurl", ignoreCase = true) -> MimeTypes.APPLICATION_M3U8
            candidate.mimeType.contains("dash", ignoreCase = true) -> MimeTypes.APPLICATION_MPD
            candidate.mimeType.contains("flv", ignoreCase = true) -> MimeTypes.VIDEO_FLV
            candidate.mimeType.contains("mp4", ignoreCase = true) -> MimeTypes.VIDEO_MP4
            else -> null
        }
        val meta = MediaMetadata.Builder().setTitle(title).build()
        return MediaItem.Builder()
            .setUri(candidate.url)
            .setMediaMetadata(meta)
            .apply { mime?.let { setMimeType(it) } }
            .build()
    }

    fun release() {
        player?.release()
        player = null
    }
}
