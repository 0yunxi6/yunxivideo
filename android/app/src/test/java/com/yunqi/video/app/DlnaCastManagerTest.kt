package com.yunqi.video.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DlnaCastManagerTest {
    @Test
    fun `accepts parser media outputs`() {
        assertTrue(DlnaCastManager.isCastableParserOutput("https://cdn.example.test/highest/index.m3u8?token=abc"))
        assertTrue(DlnaCastManager.isCastableParserOutput("https://cdn.example.test/movie.mp4?sign=abc"))
        assertTrue(DlnaCastManager.isCastableParserOutput("http://115.159.212.190/api/resolve/hls?token=abc"))
    }

    @Test
    fun `rejects official watch pages and individual segments`() {
        assertFalse(DlnaCastManager.isCastableParserOutput("https://v.qq.com/x/cover/example.html"))
        assertFalse(DlnaCastManager.isCastableParserOutput("https://www.youku.com/v_show/id_example.html"))
        assertFalse(DlnaCastManager.isCastableParserOutput("https://www.iqiyi.com/v_example.html"))
        assertFalse(DlnaCastManager.isCastableParserOutput("https://www.mgtv.com/b/123/456.html"))
        assertFalse(DlnaCastManager.isCastableParserOutput("https://www.bilibili.com/video/BV1example"))
        assertFalse(DlnaCastManager.isCastableParserOutput("https://cdn.example.test/segment-001.ts"))
        assertFalse(DlnaCastManager.isCastableParserOutput("https://cdn.example.test/video-001.m4s"))
    }

    @Test
    fun `rejects non http media values`() {
        assertFalse(DlnaCastManager.isCastableParserOutput("file:///sdcard/movie.mp4"))
        assertFalse(DlnaCastManager.isCastableParserOutput("javascript:alert(1)"))
        assertFalse(DlnaCastManager.isCastableParserOutput(""))
    }
}
