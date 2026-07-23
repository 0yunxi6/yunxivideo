package com.yunqi.video.app;

import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebResourceError;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.annotation.Nullable;
import androidx.webkit.WebViewAssetLoader;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class AppWebViewClient extends WebViewClient {
    private final MainActivity activity;
    private final WebViewAssetLoader assetLoader;

    public AppWebViewClient(MainActivity activity, WebViewAssetLoader assetLoader) {
        this.activity = activity;
        this.assetLoader = assetLoader;
    }

    @Override
    public void onPageStarted(WebView view, String url, Bitmap favicon) {
        super.onPageStarted(view, url, favicon);
        activity.setPageLoading(true);
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        super.onPageFinished(view, url);
        activity.setPageLoading(false);
        activity.notifyNetworkState();
        activity.injectPlaybackEndedHook();
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        super.onReceivedError(view, request, error);
        if (request != null && request.isForMainFrame()) {
            activity.setPageLoading(false);
            activity.showRecoverableError("页面加载失败，请检查网络或稍后重试");
        }
    }

    @Override
    public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
        super.onReceivedError(view, errorCode, description, failingUrl);
        activity.setPageLoading(false);
        activity.showRecoverableError("页面加载失败，请检查网络或稍后重试");
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return request.isForMainFrame() && handleUrl(request.getUrl());
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, String url) {
        return handleLegacyUrl(Uri.parse(url));
    }

    @Nullable
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        activity.observeResourceRequest(request.getUrl().toString(), request.getRequestHeaders());
        WebResourceResponse response = assetLoader.shouldInterceptRequest(request.getUrl());
        if (response != null) return response;
        WebResourceResponse injected = maybeInjectPlaybackHook(request);
        return injected != null ? injected : super.shouldInterceptRequest(view, request);
    }

    @Nullable
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
        activity.observeResourceRequest(url, null);
        WebResourceResponse response = assetLoader.shouldInterceptRequest(Uri.parse(url));
        return response != null ? response : super.shouldInterceptRequest(view, url);
    }

    private boolean handleUrl(Uri uri) {
        String scheme = uri.getScheme();
        if (scheme == null) return false;
        if ("https".equalsIgnoreCase(scheme) && "appassets.androidplatform.net".equalsIgnoreCase(uri.getHost())) return false;
        if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
            // 任务 19.2：白名单内的解析 / 视频域名仍由 WebView 内加载（解析 iframe 需要）；
            // 白名单外的 URL 交给系统浏览器并向后端上报一条审计日志（R6.3、R1.11）。
            if (TrustedHostMatcher.isAllowed(uri, TrustedHostMatcher.defaultHosts())) {
                return false;
            }
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                activity.startActivity(intent);
            } catch (Exception ignored) {
                activity.showShortMessage("无法打开该链接");
            }
            return true;
        }
        if ("yunqi-video".equalsIgnoreCase(scheme)) {
            activity.handleLaunchUri(uri);
            return true;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            activity.startActivity(intent);
        } catch (Exception ignored) {
            activity.showShortMessage("无法打开该链接");
        }
        return true;
    }

    private boolean handleLegacyUrl(Uri uri) {
        String scheme = uri.getScheme();
        if (scheme == null) return false;
        if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) return false;
        return handleUrl(uri);
    }

    private WebResourceResponse maybeInjectPlaybackHook(WebResourceRequest request) {
        if (request == null || request.getUrl() == null || !"GET".equalsIgnoreCase(request.getMethod())) return null;
        String url = request.getUrl().toString();
        if (!acceptsHtml(request, url)) return null;
        if (!isLikelyPlayerDocument(url)) return null;
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(10000);
            connection.setInstanceFollowRedirects(true);
            connection.setUseCaches(false);
            for (Map.Entry<String, String> entry : request.getRequestHeaders().entrySet()) {
                String key = entry.getKey();
                String value = entry.getValue();
                if (key == null || value == null) continue;
                String lower = key.toLowerCase(Locale.ROOT);
                if ("host".equals(lower) || "connection".equals(lower) || "range".equals(lower) || "accept-encoding".equals(lower)) continue;
                connection.setRequestProperty(key, value);
            }
            connection.setRequestProperty("Accept-Encoding", "identity");
            int status = connection.getResponseCode();
            String contentType = connection.getContentType();
            if (contentType == null || !contentType.toLowerCase(Locale.ROOT).contains("text/html")) return null;
            String html = readText(status >= 400 ? connection.getErrorStream() : connection.getInputStream());
            byte[] bytes = injectHook(html).getBytes(StandardCharsets.UTF_8);
            Map<String, String> headers = responseHeaders(connection);
            headers.put("Content-Type", "text/html; charset=utf-8");
            headers.put("Content-Length", String.valueOf(bytes.length));
            String reason = connection.getResponseMessage();
            if (reason == null || reason.trim().isEmpty()) reason = status >= 400 ? "Error" : "OK";
            return new WebResourceResponse("text/html", "UTF-8", status, reason, headers, new ByteArrayInputStream(bytes));
        } catch (Exception ignored) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private boolean isLikelyPlayerDocument(String url) {
        String lower = url == null ? "" : url.toLowerCase(Locale.ROOT);
        return lower.contains("/web?url=")
                || (lower.contains("player") && lower.contains("url="))
                || (lower.contains("parse") && lower.contains("url="));
    }

    private boolean acceptsHtml(WebResourceRequest request, String url) {
        String lowerUrl = url == null ? "" : url.toLowerCase(Locale.ROOT);
        if (lowerUrl.endsWith(".js") || lowerUrl.endsWith(".css") || lowerUrl.endsWith(".png") || lowerUrl.endsWith(".jpg") || lowerUrl.endsWith(".jpeg") || lowerUrl.endsWith(".webp") || lowerUrl.endsWith(".svg")) return false;
        String accept = "";
        for (Map.Entry<String, String> entry : request.getRequestHeaders().entrySet()) {
            if (entry.getKey() != null && "accept".equalsIgnoreCase(entry.getKey())) {
                accept = entry.getValue() == null ? "" : entry.getValue().toLowerCase(Locale.ROOT);
                break;
            }
        }
        return accept.isEmpty() || accept.contains("text/html") || accept.contains("*/*");
    }

    private String injectHook(String html) {
        String script = "<script>(function(){if(window.__yunqiNativeMediaHook)return;window.__yunqiNativeMediaHook=1;var last=0;function progress(v,force){try{var d=Math.floor(Number(v.duration)||0),p=Math.floor(Number(v.currentTime)||0);if(d<=0||p<0)return;var now=Date.now();if(!force&&now-last<5000)return;last=now;YunqiVideoNative.playbackProgress(JSON.stringify({source:'injected-video',url:location.href,positionSeconds:p,durationSeconds:d,time:now}));}catch(e){}}function report(v){try{var u=v&&(v.currentSrc||v.src);if(!u||/^blob:|^data:/i.test(u))return;YunqiVideoNative.reportMediaCandidate(JSON.stringify({source:'video',url:u,mimeType:v.type||'',referer:location.href,time:Date.now()}));}catch(e){}}function seekFromMessage(v,e){try{var data=e&&e.data||{};if((data.type||'')!=='yunqi:resume-seek')return;var target=Number(data.positionSeconds||data.position||0);if(target>0){var d=Number(v.duration)||0;if(!d||target<d-20){v.currentTime=target;v.__yunqiResumeApplied=1;}}}catch(x){}}function bind(v){if(!v||v.__yunqiMediaHook)return;v.__yunqiMediaHook=1;['loadedmetadata','loadeddata','canplay','play','playing','durationchange'].forEach(function(n){v.addEventListener(n,function(){report(v);progress(v,true);},{passive:true});});['timeupdate','pause'].forEach(function(n){v.addEventListener(n,function(){progress(v,n==='pause');},{passive:true});});v.addEventListener('ended',function(){progress(v,true);try{YunqiVideoNative.playbackEnded(JSON.stringify({source:'injected-video',url:location.href,time:Date.now()}));}catch(e){}},{passive:true});window.addEventListener('message',function(e){seekFromMessage(v,e);});report(v);progress(v,true);}function scan(){try{document.querySelectorAll('video').forEach(bind);}catch(e){}}scan();setInterval(scan,1500);new MutationObserver(scan).observe(document.documentElement||document,{childList:true,subtree:true});})();</script>";
        String lower = html.toLowerCase(Locale.ROOT);
        int body = lower.lastIndexOf("</body>");
        if (body >= 0) return html.substring(0, body) + script + html.substring(body);
        int head = lower.lastIndexOf("</head>");
        if (head >= 0) return html.substring(0, head) + script + html.substring(head);
        return html + script;
    }

    private Map<String, String> responseHeaders(HttpURLConnection connection) {
        Map<String, String> headers = new HashMap<>();
        for (Map.Entry<String, List<String>> entry : connection.getHeaderFields().entrySet()) {
            if (entry.getKey() == null || entry.getValue() == null || entry.getValue().isEmpty()) continue;
            String lower = entry.getKey().toLowerCase(Locale.ROOT);
            if ("content-security-policy".equals(lower) || "content-encoding".equals(lower) || "content-length".equals(lower)) continue;
            headers.put(entry.getKey(), String.join(", ", entry.getValue()));
        }
        return headers;
    }

    private String readText(InputStream inputStream) throws Exception {
        if (inputStream == null) return "";
        ByteArrayOutputStream outputStream = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int count;
        while ((count = inputStream.read(buffer)) != -1) outputStream.write(buffer, 0, count);
        return outputStream.toString("UTF-8");
    }
}
