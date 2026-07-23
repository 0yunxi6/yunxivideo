package com.yunqi.video.app.native.parser

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MediaUrlCacheTest {
    @After
    fun clearCache() {
        MediaUrlCache.clear()
    }

    @Test
    fun `keeps hls manifest when media segments arrive later`() {
        MediaUrlCache.put("official-page", "https://cdn.example.test/master.m3u8?token=1")
        MediaUrlCache.put("official-page", "https://cdn.example.test/video-0001.m4s?token=1")

        assertEquals(
            "https://cdn.example.test/master.m3u8?token=1",
            MediaUrlCache.getCastable("official-page"),
        )
        assertEquals(
            "application/vnd.apple.mpegurl",
            MediaUrlCache.mimeType(MediaUrlCache.getCastable("official-page").orEmpty()),
        )
    }

    @Test
    fun `does not cast a dash segment as a standalone video`() {
        MediaUrlCache.put("official-page", "https://cdn.example.test/video-0001.m4s")

        assertNull(MediaUrlCache.getCastable("official-page"))
    }

    @Test
    fun `removes only the failed source so a fresh manifest can replace it`() {
        MediaUrlCache.put("failed-page", "https://cdn.example.test/bad.m3u8")
        MediaUrlCache.put("other-page", "https://cdn.example.test/other.m3u8")

        MediaUrlCache.remove("failed-page")
        MediaUrlCache.put("failed-page", "https://cdn.example.test/fresh.m3u8")

        assertEquals(
            "https://cdn.example.test/fresh.m3u8",
            MediaUrlCache.getCastable("failed-page"),
        )
        assertEquals(
            "https://cdn.example.test/other.m3u8",
            MediaUrlCache.getCastable("other-page"),
        )
    }
}
