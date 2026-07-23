package com.yunqi.video.app.native.parser

import com.yunqi.video.app.native.data.ParserApi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ParserPlaybackPolicyTest {
    private val officialPage = "https://v.qq.com/x/cover/example.html"
    private val defaultA = ParserApi(
        name = "\u9ed8\u8ba4A",
        url = "https://parser.example/player?url=",
    )

    @Test
    fun selectsOnlyNamedDefaultAWhenMultipleLinesExist() {
        val defaultF = ParserApi("\u9ed8\u8ba4F", "https://other.example/?url=")

        assertEquals(defaultA, ParserPlaybackPolicy.selectDefaultA(listOf(defaultF, defaultA)))
        assertEquals(null, ParserPlaybackPolicy.selectDefaultA(listOf(defaultF, defaultF.copy(name = "B"))))
    }

    @Test
    fun fragmentsAndOfficialPagesAreNeverNativeCandidates() {
        assertFalse(ParserPlaybackPolicy.isNativeMediaUrl("https://cdn.example/segment.m4s"))
        assertFalse(ParserPlaybackPolicy.isNativeMediaUrl("https://cdn.example/segment.ts"))
        assertFalse(ParserPlaybackPolicy.isNativeMediaUrl(officialPage))

        val officialCandidate = candidate("https://v.qq.com/video/stream.m3u8")
        assertTrue(
            ParserPlaybackPolicy.validateParsedCandidate(officialPage, defaultA, officialCandidate).isFailure
        )
    }

    @Test
    fun parserProvenanceAndSessionHeadersArePreserved() {
        val candidate = candidate("https://media.cdn.example/master.m3u8")
        val validated = ParserPlaybackPolicy.validateParsedCandidate(officialPage, defaultA, candidate)

        assertTrue(validated.isSuccess)
        assertEquals("https://parser.example/watch", candidate.playbackHeaders()["Referer"])
        assertEquals("session=abc", candidate.playbackHeaders()["Cookie"])
        assertEquals(DEFAULT_PARSER_USER_AGENT, candidate.playbackHeaders()["User-Agent"])
        assertEquals("https://parser.example", candidate.playbackHeaders()["Origin"])
    }

    @Test
    fun parserProofMustMatchCurrentOfficialPage() {
        val candidate = candidate("https://media.cdn.example/master.m3u8").copy(
            parserPageUrl = "https://other-parser.example/?url=wrong"
        )

        assertTrue(ParserPlaybackPolicy.validateParsedCandidate(officialPage, defaultA, candidate).isFailure)
    }

    private fun candidate(url: String) = MediaCandidate(
        url = url,
        mimeType = "application/vnd.apple.mpegurl",
        referer = "https://parser.example/watch",
        parserName = defaultA.name,
        cookie = "session=abc",
        userAgent = DEFAULT_PARSER_USER_AGENT,
        origin = "https://parser.example",
        parserPageUrl = defaultA.fullUrl(officialPage),
        sourceUrl = officialPage,
    )
}
