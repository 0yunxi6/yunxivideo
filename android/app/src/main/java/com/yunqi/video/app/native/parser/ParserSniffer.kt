package com.yunqi.video.app.native.parser

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import com.yunqi.video.app.native.data.ParserApi
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

/**
 * 隐藏 WebView 解析嗅探器（A 方案核心）。
 *
 * 关键：必须把 WebView 真实挂到 Activity 的 decorView 上（1×1 透明），
 * 不挂的话 JS 不会跑、播放器不会发请求、嗅探永远拿不到 m3u8。
 */
class ParserSniffer(@Suppress("UNUSED_PARAMETER") applicationContext: Context) {

    suspend fun sniff(activity: Activity, target: String, parsers: List<ParserApi>, timeoutMs: Long = 60_000L): String {
        return sniffCandidate(activity, target, parsers, timeoutMs).url
    }

    suspend fun sniffCandidate(
        activity: Activity,
        target: String,
        parsers: List<ParserApi>,
        timeoutMs: Long = 30_000L,
    ): MediaCandidate {
        val parser = ParserPlaybackPolicy.selectDefaultA(parsers)
            ?: throw SniffFailure("没有可用的默认A解析线路")
        val loaderUrl = parser.fullUrl(target)
        if (loaderUrl.isBlank() || loaderUrl == target) {
            throw SniffFailure("默认A解析线路配置无效")
        }
        return try {
            val candidate = sniffOne(activity, parser, target, loaderUrl, timeoutMs)
            ParserPlaybackPolicy.validateParsedCandidate(target, parser, candidate).getOrThrow()
        } catch (e: TimeoutCancellationException) {
            throw SniffFailure("默认A解析超时")
        } catch (e: SniffFailure) {
            throw e
        } catch (e: Exception) {
            throw SniffFailure(e.message ?: "默认A解析失败")
        }
    }

    private suspend fun sniffOne(
        activity: Activity,
        parser: ParserApi,
        target: String,
        loaderUrl: String,
        timeoutMs: Long,
    ): MediaCandidate =
        withContext(Dispatchers.Main) {
            withTimeout(timeoutMs) {
                suspendCancellableCoroutine { cont ->
                    val deferred = CompletableDeferred<MediaCandidate>()
                    val container = mountHiddenContainer(activity)
                    val webView = createWebView(activity, deferred, parser, target, loaderUrl)
                    container.addView(
                        webView,
                        FrameLayout.LayoutParams(1, 1).apply {
                            // 不放在屏幕中央免得截断点击
                            gravity = Gravity.BOTTOM or Gravity.END
                        }
                    )

                    fun cleanup() {
                        Handler(Looper.getMainLooper()).post {
                            runCatching {
                                webView.stopLoading()
                                webView.loadUrl("about:blank")
                                webView.removeJavascriptInterface(BRIDGE_NAME)
                                container.removeView(webView)
                                webView.destroy()
                                detachHiddenContainer(container)
                            }
                        }
                    }

                    cont.invokeOnCancellation { cleanup() }
                    deferred.invokeOnCompletion { cause ->
                        cleanup()
                        if (cont.isActive) {
                            if (cause == null) {
                                cont.resumeWith(Result.success(deferred.getCompleted()))
                            } else {
                                cont.resumeWith(Result.failure(cause))
                            }
                        }
                    }

                    webView.loadUrl(loaderUrl)
                }
            }
        }

    @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
    private fun createWebView(
        activity: Activity,
        deferred: CompletableDeferred<MediaCandidate>,
        parser: ParserApi,
        target: String,
        loaderUrl: String,
    ): WebView {
        val webView = WebView(activity)
        val settings: WebSettings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        @Suppress("DEPRECATION")
        settings.databaseEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.loadWithOverviewMode = true
        settings.useWideViewPort = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        @Suppress("DEPRECATION")
        settings.allowFileAccessFromFileURLs = false
        @Suppress("DEPRECATION")
        settings.allowUniversalAccessFromFileURLs = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) settings.safeBrowsingEnabled = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        settings.userAgentString = DEFAULT_PARSER_USER_AGENT
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        fun completeCandidate(
            mediaUrl: String,
            mimeType: String,
            referer: String,
            headers: Map<String, String> = emptyMap(),
        ) {
            if (!deferred.isActive || !ParserPlaybackPolicy.isNativeMediaUrl(mediaUrl)) return
            val requestReferer = headers.header("Referer").ifBlank { referer.ifBlank { loaderUrl } }
            val cookie = headers.header("Cookie").ifBlank {
                runCatching { CookieManager.getInstance().getCookie(mediaUrl) }.getOrNull().orEmpty()
            }
            deferred.complete(
                MediaCandidate(
                    url = mediaUrl,
                    mimeType = mimeType.ifBlank { guessMime(mediaUrl) },
                    referer = requestReferer,
                    parserName = parser.name,
                    cookie = cookie,
                    userAgent = headers.header("User-Agent").ifBlank { DEFAULT_PARSER_USER_AGENT },
                    origin = headers.header("Origin"),
                    parserId = parser.id,
                    parserPageUrl = loaderUrl,
                    sourceUrl = target,
                )
            )
        }

        webView.addJavascriptInterface(
            CandidateBridge { mediaUrl, mimeType, referer ->
                completeCandidate(mediaUrl, mimeType, referer)
            },
            BRIDGE_NAME,
        )
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                val url = request?.url?.toString().orEmpty()
                if (url.isNotEmpty() && ParserPlaybackPolicy.isNativeMediaUrl(url)) {
                    completeCandidate(
                        mediaUrl = url,
                        mimeType = guessMime(url),
                        referer = loaderUrl,
                        headers = request?.requestHeaders.orEmpty(),
                    )
                }
                return null
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                view?.evaluateJavascript(SNIFF_HOOK_JS, null)
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?,
            ) {
                if (request?.isForMainFrame == true && deferred.isActive) {
                    deferred.completeExceptionally(
                        SniffFailure(error?.description?.toString() ?: "默认A解析页加载失败")
                    )
                }
            }
        }
        return webView
    }

    private fun mountHiddenContainer(activity: Activity): FrameLayout {
        val decor = activity.window.decorView as ViewGroup
        // 复用同一个容器，避免反复 add/remove 影响布局抖动
        val existing = decor.findViewWithTag<FrameLayout>(TAG_CONTAINER)
        if (existing != null) return existing
        val container = FrameLayout(activity).apply {
            tag = TAG_CONTAINER
            visibility = View.VISIBLE
            alpha = 0.01f
            isClickable = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        }
        decor.addView(container, FrameLayout.LayoutParams(1, 1, Gravity.BOTTOM or Gravity.END))
        return container
    }

    private fun detachHiddenContainer(container: FrameLayout) {
        if (container.childCount > 0) return
        runCatching {
            (container.parent as? ViewGroup)?.removeView(container)
        }
    }

    class SniffFailure(message: String) : Exception(message)

    private companion object {
        const val TAG_CONTAINER = "yunqi_sniffer_container"
        const val BRIDGE_NAME = "YunqiParserSniffer"

        val SNIFF_HOOK_JS = """
            (function() {
                if (window.__yunqiNativeSniffer) return;
                window.__yunqiNativeSniffer = true;
                function report(video) {
                    try {
                        var url = video && (video.currentSrc || video.src);
                        if (!url || /^blob:|^data:/i.test(url)) return;
                        $BRIDGE_NAME.report(url, video.type || '', location.href || '');
                    } catch (e) {}
                }
                function scan() {
                    try { document.querySelectorAll('video').forEach(report); } catch (e) {}
                }
                scan();
                new MutationObserver(scan).observe(document.documentElement || document, {
                    childList: true, subtree: true, attributes: true, attributeFilter: ['src']
                });
                setInterval(scan, 800);
            })();
        """.trimIndent()

        fun guessMime(url: String): String {
            val lower = url.lowercase()
            return when {
                lower.contains(".m3u8") || lower.contains(".m3u") -> "application/vnd.apple.mpegurl"
                lower.contains(".mpd") -> "application/dash+xml"
                lower.contains(".mp4") || lower.contains(".m4v") -> "video/mp4"
                lower.contains(".flv") -> "video/x-flv"
                else -> ""
            }
        }

        fun Map<String, String>.header(name: String): String =
            entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value.orEmpty()
    }

    private class CandidateBridge(
        private val onCandidate: (url: String, mimeType: String, referer: String) -> Unit,
    ) {
        @JavascriptInterface
        fun report(url: String?, mimeType: String?, referer: String?) {
            onCandidate(url.orEmpty(), mimeType.orEmpty(), referer.orEmpty())
        }
    }
}
