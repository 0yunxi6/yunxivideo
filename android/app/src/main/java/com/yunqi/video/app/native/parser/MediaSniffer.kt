package com.yunqi.video.app.native.parser

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import com.yunqi.video.app.native.data.ParserApi
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.util.Locale

/**
 * 隐藏 WebView 解析嗅探器。
 *
 * 用同一份 NativeBridge.request 流程不可行（CORS / iframe），所以原生层走和网页一样的
 * 路径：起一个不可见 WebView，加载解析接口，监听所有资源请求，捕获到 m3u8 / mp4 / flv
 * 之类的媒体 URL 后回调给 ExoPlayer。
 *
 * 单例：每次 [resolve] 都会重置内部 WebView 复用（参考网页 video-parse-module 的策略）。
 */
class MediaSniffer private constructor(private val context: Context) {

    private var webView: WebView? = null

    fun dispose() {
        webView?.let { wv ->
            wv.stopLoading()
            wv.loadUrl("about:blank")
            wv.removeJavascriptInterface(BRIDGE_NAME)
            wv.destroy()
        }
        webView = null
    }

    /**
     * 用一组解析线路顺序尝试目标 URL；每条线路最多 [perTryTimeoutMs] 毫秒，
     * 任意一条命中可播放媒体 URL 即返回。失败返回 [Result.failure]。
     */
    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    suspend fun resolve(
        targetUrl: String,
        parsers: List<ParserApi>,
        perTryTimeoutMs: Long = 12_000L
    ): Result<MediaCandidate> = withContext(Dispatchers.Main) {
        val parser = ParserPlaybackPolicy.selectDefaultA(parsers)
            ?: return@withContext Result.failure(IllegalArgumentException("没有可用的默认A解析线路"))
        val outcome = withTimeoutOrNull(perTryTimeoutMs) { tryParser(parser, targetUrl) }
            ?: return@withContext Result.failure(IllegalStateException("默认A解析超时"))
        if (outcome.isFailure) return@withContext outcome
        ParserPlaybackPolicy.validateParsedCandidate(
            targetUrl,
            parser,
            outcome.getOrThrow(),
        )
    }

    @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
    private suspend fun tryParser(parser: ParserApi, targetUrl: String): Result<MediaCandidate> = withContext(Dispatchers.Main) {
        val deferred = CompletableDeferred<MediaCandidate>()
        val wv = ensureWebView()
        val client = SnifferClient(deferred, parser, targetUrl)
        wv.webViewClient = client
        wv.webChromeClient = WebChromeClient()
        wv.removeJavascriptInterface(BRIDGE_NAME)
        wv.addJavascriptInterface(SnifferBridge(deferred, parser, targetUrl), BRIDGE_NAME)
        try {
            wv.stopLoading()
            wv.clearHistory()
            wv.loadUrl(parser.fullUrl(targetUrl))
            val candidate = deferred.await()
            Result.success(candidate)
        } catch (e: Exception) {
            Result.failure(e)
        } finally {
            wv.stopLoading()
            wv.loadUrl("about:blank")
        }
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun ensureWebView(): WebView {
        webView?.let { return it }
        val wv = WebView(context).apply {
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                userAgentString = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 YunqiVideoSniffer"
                allowFileAccess = false
                allowContentAccess = false
                cacheMode = WebSettings.LOAD_DEFAULT
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.LOLLIPOP) {
                    mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                }
            }
            visibility = android.view.View.GONE
        }
        webView = wv
        return wv
    }

    private class SnifferClient(
        private val deferred: CompletableDeferred<MediaCandidate>,
        private val parser: ParserApi,
        private val targetUrl: String
    ) : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
            val url = request?.url?.toString().orEmpty()
            if (looksLikeMedia(url) && !deferred.isCompleted) {
                deferred.complete(MediaCandidate(
                    url = url,
                    mimeType = guessMime(url),
                    referer = view?.url ?: parser.fullUrl(targetUrl),
                    parserName = parser.name,
                    cookie = runCatching { CookieManager.getInstance().getCookie(url) }.getOrNull().orEmpty(),
                    userAgent = request?.requestHeaders?.entries
                        ?.firstOrNull { it.key.equals("User-Agent", true) }?.value
                        .orEmpty().ifBlank { DEFAULT_PARSER_USER_AGENT },
                    origin = request?.requestHeaders?.entries
                        ?.firstOrNull { it.key.equals("Origin", true) }?.value.orEmpty(),
                    parserId = parser.id,
                    parserPageUrl = parser.fullUrl(targetUrl),
                    sourceUrl = targetUrl,
                ))
            }
            return super.shouldInterceptRequest(view, request)
        }

        override fun onPageFinished(view: WebView?, url: String?) {
            // 注入和网页同款的 video 钩子，给后续 timeupdate / src 变化打点
            view?.evaluateJavascript(SNIFF_HOOK_JS, null)
        }
    }

    private class SnifferBridge(
        private val deferred: CompletableDeferred<MediaCandidate>,
        private val parser: ParserApi,
        private val targetUrl: String
    ) {
        @JavascriptInterface
        fun reportMediaCandidate(json: String?) {
            try {
                val obj = JSONObject(json ?: return)
                val url = obj.optString("url")
                if (url.isBlank() || deferred.isCompleted) return
                if (!looksLikeMedia(url)) return
                deferred.complete(
                    MediaCandidate(
                        url = url,
                        mimeType = obj.optString("mimeType").ifBlank { guessMime(url) },
                        referer = obj.optString("referer").ifBlank { parser.fullUrl(targetUrl) },
                        parserName = parser.name,
                        cookie = runCatching { CookieManager.getInstance().getCookie(url) }.getOrNull().orEmpty(),
                        userAgent = DEFAULT_PARSER_USER_AGENT,
                        parserId = parser.id,
                        parserPageUrl = parser.fullUrl(targetUrl),
                        sourceUrl = targetUrl,
                    )
                )
            } catch (_: Exception) {
            }
        }
    }

    companion object {
        private const val BRIDGE_NAME = "YunqiVideoSnifferBridge"

        @Volatile
        private var instance: MediaSniffer? = null

        fun get(context: Context): MediaSniffer {
            instance?.let { return it }
            return synchronized(this) {
                instance ?: MediaSniffer(context.applicationContext).also { instance = it }
            }
        }

        private fun looksLikeMedia(url: String): Boolean {
            return ParserPlaybackPolicy.isNativeMediaUrl(url)
        }

        private fun guessMime(url: String): String {
            val lower = url.lowercase(Locale.ROOT)
            return when {
                lower.contains(".m3u8") -> "application/vnd.apple.mpegurl"
                lower.contains(".mp4") -> "video/mp4"
                lower.contains(".flv") -> "video/x-flv"
                lower.contains(".mpd") -> "application/dash+xml"
                else -> ""
            }
        }

        // 注入到解析页：扫到 <video> 元素就回调 reportMediaCandidate
        private const val SNIFF_HOOK_JS = """
            (function(){
              if (window.__yunqiSnifferHook) return;
              window.__yunqiSnifferHook = 1;
              function report(v){
                try {
                  var u = v && (v.currentSrc || v.src);
                  if (!u || /^blob:|^data:/i.test(u)) return;
                  YunqiVideoSnifferBridge.reportMediaCandidate(JSON.stringify({
                    url: u, mimeType: v.type || '', referer: location.href, time: Date.now()
                  }));
                } catch (e) {}
              }
              function scan(){ try { document.querySelectorAll('video').forEach(report) } catch(e){} }
              scan();
              setInterval(scan, 800);
              new MutationObserver(scan).observe(document.documentElement || document, { childList: true, subtree: true });
            })();
        """
    }
}

/** 媒体候选结果。ExoPlayer 据此构造 MediaSource。 */
data class MediaCandidate(
    val url: String,
    val mimeType: String,
    val referer: String,
    val parserName: String,
    val cookie: String = "",
    val userAgent: String = DEFAULT_PARSER_USER_AGENT,
    val origin: String = "",
    val parserId: String = "",
    val parserPageUrl: String = "",
    val sourceUrl: String = "",
) {
    /** Headers captured from the parser request, reused for manifests and segments. */
    fun playbackHeaders(): Map<String, String> = buildMap {
        if (referer.isNotBlank()) put("Referer", referer)
        if (cookie.isNotBlank()) put("Cookie", cookie)
        if (userAgent.isNotBlank()) put("User-Agent", userAgent)
        if (origin.isNotBlank()) put("Origin", origin)
    }
}

internal const val DEFAULT_PARSER_USER_AGENT =
    "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 " +
        "(KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 YunqiVideo/Android"
