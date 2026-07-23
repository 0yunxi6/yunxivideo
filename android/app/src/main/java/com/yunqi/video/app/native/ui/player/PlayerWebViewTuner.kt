package com.yunqi.video.app.native.ui.player

import android.os.Build
import android.webkit.WebView
import androidx.webkit.UserAgentMetadata
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * 播放 WebView 的画质/流畅度调优。
 *
 * UA Client Hints 与移动端身份保持一致，让解析页使用响应式手机布局。
 *
 * 同时向所有 frame（含解析站跨域 iframe）注入 document-start 脚本：
 * 拦截页面对 window.Hls 的赋值，给解析站内嵌的 hls.js 播放器强制
 * 最高清晰度 + 更大缓冲，从源头解决"App 里糊、卡"的问题。
 */
internal object PlayerWebViewTuner {

    fun tune(webView: WebView) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            webView.settings.offscreenPreRaster = true
        }
        applyMobileClientHints(webView)
        installQualityBooster(webView)
    }

    private fun applyMobileClientHints(webView: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.USER_AGENT_METADATA)) return
        runCatching {
            val brands = listOf(
                UserAgentMetadata.BrandVersion.Builder()
                    .setBrand("Chromium").setMajorVersion("124").setFullVersion("124.0.0.0").build(),
                UserAgentMetadata.BrandVersion.Builder()
                    .setBrand("Google Chrome").setMajorVersion("124").setFullVersion("124.0.0.0").build(),
                UserAgentMetadata.BrandVersion.Builder()
                    .setBrand("Not-A.Brand").setMajorVersion("99").setFullVersion("99.0.0.0").build()
            )
            val metadata = UserAgentMetadata.Builder()
                .setBrandVersionList(brands)
                .setFullVersion("124.0.0.0")
                .setPlatform("Android")
                .setPlatformVersion("14.0.0")
                .setArchitecture("")
                .setBitness(64)
                .setMobile(true)
                .setModel("Android")
                .setWow64(false)
                .build()
            WebSettingsCompat.setUserAgentMetadata(webView.settings, metadata)
        }
    }

    private fun installQualityBooster(webView: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return
        runCatching {
            WebViewCompat.addDocumentStartJavaScript(webView, QUALITY_BOOST_JS, setOf("*"))
        }
    }

    /**
     * 解析站播放器普遍用 hls.js（DPlayer/ArtPlayer/XGPlayer 内部也依赖全局 Hls）。
     * 在 document-start 时给 window.Hls 装 setter：页面脚本一旦挂上 Hls，
     * 就替换成包装过的构造器 —— 合并高画质/大缓冲配置，并在清单解析后锁到最高档。
     */
    private val QUALITY_BOOST_JS = """
        (function () {
          if (window.__yunqiQualityBoost__) return;
          window.__yunqiQualityBoost__ = true;
          var BOOST = {
            capLevelToPlayerSize: false,
            capLevelOnFPSDrop: false,
            ignoreDevicePixelRatio: true,
            testBandwidth: false,
            abrEwmaDefaultEstimate: 8000000,
            startFragPrefetch: true,
            maxBufferLength: 60,
            maxMaxBufferLength: 180,
            maxBufferSize: 120000000,
            maxStarvationDelay: 8,
            maxLoadingDelay: 8,
            fragLoadingMaxRetry: 8,
            levelLoadingMaxRetry: 6,
            manifestLoadingMaxRetry: 4
          };
          function bestLevel(levels) {
            var best = 0;
            for (var i = 1; i < levels.length; i++) {
              var a = levels[i], b = levels[best];
              if ((a.height || 0) * 10000000 + (a.bitrate || 0) >
                  (b.height || 0) * 10000000 + (b.bitrate || 0)) best = i;
            }
            return best;
          }
          function wrap(Real) {
            if (!Real || typeof Real !== 'function' || Real.__yunqiWrapped__) return Real;
            function YunqiHls(cfg) {
              var inst = new Real(Object.assign({}, cfg || {}, BOOST));
              try {
                inst.on(Real.Events.MANIFEST_PARSED, function () {
                  try {
                    var lv = inst.levels || [];
                    if (!lv.length) return;
                    var best = bestLevel(lv);
                    inst.autoLevelCapping = -1;
                    inst.startLevel = best;
                    inst.loadLevel = best;
                    inst.currentLevel = best;
                  } catch (e) {}
                });
              } catch (e) {}
              return inst;
            }
            YunqiHls.prototype = Real.prototype;
            try { Object.setPrototypeOf(YunqiHls, Real); } catch (e) {}
            YunqiHls.__yunqiWrapped__ = true;
            return YunqiHls;
          }
          var current = wrap(window.Hls);
          try {
            Object.defineProperty(window, 'Hls', {
              configurable: true,
              get: function () { return current; },
              set: function (v) { current = wrap(v); }
            });
          } catch (e) {}
          document.addEventListener('loadedmetadata', function (ev) {
            var v = ev.target;
            if (v && v.tagName === 'VIDEO') { try { v.preload = 'auto'; } catch (e) {} }
          }, true);
        })();
    """.trimIndent()
}
