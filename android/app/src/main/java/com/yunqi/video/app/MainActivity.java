package com.yunqi.video.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.app.PictureInPictureParams;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Rational;
import android.view.HapticFeedbackConstants;
import android.webkit.WebViewRenderProcess;
import android.webkit.WebViewRenderProcessClient;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.core.content.ContextCompat;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Locale;
import java.util.Map;

public class MainActivity extends Activity {
    private static final String APP_ORIGIN = "https://appassets.androidplatform.net";
    private static final String HOME_URL = APP_ORIGIN + "/assets/www/index.html";
    private static final float MAX_PREFERRED_REFRESH_RATE = 165f;
    private WebView webView;
    private FrameLayout root;
    private FrameLayout webContainer;
    private LinearLayout splashView;
    private TextView errorView;
    private ProgressBar topProgress;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private DlnaCastManager dlnaCastManager;
    private DlnaProxyServer dlnaProxyServer;
    private String lastMediaUrl = "";
    private String lastMediaMimeType = "";
    private String lastMediaReferer = "";
    private String lastMediaUserAgent = "";
    private String lastMediaCookie = "";
    private String pendingLaunchQuery = "";
    private boolean receiverRegistered = false;
    private boolean downloadReceiverRegistered = false;
    private boolean playbackActive = false;
    private long lastBackPressedAt = 0L;
    private long updateDownloadId = -1L;

    private final Runnable downloadProgressRunnable = new Runnable() {
        @Override
        public void run() {
            pollDownloadProgress();
        }
    };

    private final BroadcastReceiver networkReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            notifyNetworkState();
        }
    };

    private final BroadcastReceiver downloadReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            long id = intent == null ? -1L : intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
            if (id == updateDownloadId) handleDownloadComplete(id);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureWindow();
        dlnaCastManager = new DlnaCastManager(this);
        dlnaProxyServer = new DlnaProxyServer();
        buildLayout();
        configureWebView();
        handleIntent(getIntent());
        loadHome();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
        deliverLaunchParams();
    }

    @Override
    protected void onResume() {
        super.onResume();
        registerNetworkReceiver();
        if (webView != null) webView.onResume();
        notifyVisibility(false);
        notifyNetworkState();
    }

    @Override
    protected void onPause() {
        notifyVisibility(true);
        if (webView != null && !playbackActive) webView.onPause();
        unregisterNetworkReceiver();
        unregisterDownloadReceiver();
        handler.removeCallbacks(downloadProgressRunnable);
        super.onPause();
    }

    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        enterPipIfPlaying();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webContainer.removeView(webView);
            webView.removeAllViews();
            webView.destroy();
            webView = null;
        }
        unregisterDownloadReceiver();
        handler.removeCallbacks(downloadProgressRunnable);
        if (dlnaProxyServer != null) dlnaProxyServer.stop();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (customView != null) {
            hideCustomView();
            return;
        }
        callWebBack(consumed -> {
            if (Boolean.TRUE.equals(consumed)) return;
            if (webView != null && webView.canGoBack()) {
                webView.goBack();
                return;
            }
            long now = System.currentTimeMillis();
            if (now - lastBackPressedAt < 1800) {
                MainActivity.super.onBackPressed();
                return;
            }
            lastBackPressedAt = now;
            showShortMessage("再按一次退出云栖视频");
        });
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void configureWebView() {
        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webContainer.addView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        // 任务 18.1 / R1.9 / R6.1：禁用 file:// URL 跨源访问与 file 域加载
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            // 任务 18.1：默认 NEVER_ALLOW，避免 HTTPS 页面拉 HTTP 子资源带来风险。
            // 历史第三方解析需要混合内容时由解析侧切换，不在壳层放开。
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);
        }
        CookieManager.getInstance().setAcceptCookie(true);
        lastMediaUserAgent = settings.getUserAgentString();

        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        webView.setWebViewClient(new AppWebViewClient(this, assetLoader));
        webView.setWebChromeClient(new YunqiChromeClient());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            webView.setWebViewRenderProcessClient(new WebViewRenderProcessClient() {
                @Override
                public void onRenderProcessUnresponsive(WebView view, WebViewRenderProcess renderer) {
                    showRecoverableError("页面暂时无响应，请点此恢复");
                }

                @Override
                public void onRenderProcessResponsive(WebView view, WebViewRenderProcess renderer) {
                }
            });
        }
        webView.addJavascriptInterface(new NativeBridge(this), "YunqiVideoNative");
        webView.setDownloadListener(createDownloadListener());
        applyPreferredFrameRate(webView);
    }

    private void configureWindow() {
        Window window = getWindow();
        window.setStatusBarColor(Color.rgb(246, 242, 234));
        window.setNavigationBarColor(Color.WHITE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        configurePreferredRefreshRate();
    }

    private void configurePreferredRefreshRate() {
        float preferredRate = getPreferredRefreshRate();
        if (preferredRate <= 0f) return;
        Window window = getWindow();
        WindowManager.LayoutParams params = window.getAttributes();
        params.preferredRefreshRate = preferredRate;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            int modeId = getPreferredDisplayModeId(preferredRate);
            if (modeId > 0) params.preferredDisplayModeId = modeId;
        }
        window.setAttributes(params);
        applyPreferredFrameRate(window.getDecorView());
    }

    private float getPreferredRefreshRate() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            android.view.Display display = getWindowManager().getDefaultDisplay();
            android.view.Display.Mode[] modes = display.getSupportedModes();
            float best = 0f;
            for (android.view.Display.Mode mode : modes) {
                float rate = mode.getRefreshRate();
                if (rate <= MAX_PREFERRED_REFRESH_RATE && rate > best) best = rate;
            }
            if (best > 0f) return best;
        }
        return Math.min(getWindowManager().getDefaultDisplay().getRefreshRate(), MAX_PREFERRED_REFRESH_RATE);
    }

    private int getPreferredDisplayModeId(float preferredRate) {
        android.view.Display display = getWindowManager().getDefaultDisplay();
        android.view.Display.Mode[] modes = display.getSupportedModes();
        int bestModeId = 0;
        float bestRate = 0f;
        for (android.view.Display.Mode mode : modes) {
            float rate = mode.getRefreshRate();
            if (rate <= MAX_PREFERRED_REFRESH_RATE && rate > bestRate) {
                bestRate = rate;
                bestModeId = mode.getModeId();
            }
        }
        return bestModeId;
    }

    private void applyPreferredFrameRate(View view) {
        if (view == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        try {
            View.class.getMethod("setFrameRate", float.class, int.class, int.class)
                    .invoke(view, getPreferredRefreshRate(), 0, 1);
        } catch (Exception ignored) {
        }
    }

    private void buildLayout() {
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(246, 242, 234));
        webContainer = new FrameLayout(this);
        root.addView(webContainer, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        topProgress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        topProgress.setMax(100);
        topProgress.setProgress(0);
        topProgress.setVisibility(View.GONE);
        FrameLayout.LayoutParams progressParams = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3));
        progressParams.gravity = Gravity.TOP;
        root.addView(topProgress, progressParams);

        splashView = new LinearLayout(this);
        splashView.setOrientation(LinearLayout.VERTICAL);
        splashView.setGravity(Gravity.CENTER);
        splashView.setPadding(dp(28), dp(28), dp(28), dp(28));
        splashView.setBackgroundColor(Color.rgb(246, 242, 234));

        TextView logo = new TextView(this);
        logo.setText("▶");
        logo.setTextSize(40);
        logo.setTextColor(Color.WHITE);
        logo.setGravity(Gravity.CENTER);
        GradientDrawable logoBackground = new GradientDrawable();
        logoBackground.setColor(Color.rgb(217, 140, 24));
        logoBackground.setCornerRadius(dp(26));
        logo.setBackground(logoBackground);
        LinearLayout.LayoutParams logoParams = new LinearLayout.LayoutParams(dp(88), dp(88));
        logoParams.bottomMargin = dp(18);
        splashView.addView(logo, logoParams);

        TextView title = new TextView(this);
        title.setText("云栖视频");
        title.setTextSize(24);
        title.setTextColor(Color.rgb(31, 41, 55));
        title.setGravity(Gravity.CENTER);
        title.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        splashView.addView(title, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView subtitle = new TextView(this);
        subtitle.setText("正在准备播放环境");
        subtitle.setTextSize(14);
        subtitle.setTextColor(Color.rgb(102, 112, 133));
        subtitle.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subtitleParams = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        subtitleParams.topMargin = dp(8);
        splashView.addView(subtitle, subtitleParams);

        ProgressBar spinner = new ProgressBar(this);
        LinearLayout.LayoutParams spinnerParams = new LinearLayout.LayoutParams(dp(34), dp(34));
        spinnerParams.topMargin = dp(22);
        splashView.addView(spinner, spinnerParams);

        root.addView(splashView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        errorView = new TextView(this);
        errorView.setText("页面加载失败\n\n请检查网络后点此重试");
        errorView.setTextSize(16);
        errorView.setTextColor(Color.rgb(51, 65, 85));
        errorView.setGravity(Gravity.CENTER);
        errorView.setPadding(dp(28), dp(28), dp(28), dp(28));
        errorView.setBackgroundColor(Color.rgb(248, 250, 252));
        errorView.setVisibility(View.GONE);
        errorView.setOnClickListener(v -> reloadHome());
        root.addView(errorView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        applyPreferredFrameRate(root);
    }

    private void loadHome() {
        webView.loadUrl(HOME_URL + pendingLaunchQuery);
    }

    public void reloadHome() {
        if (errorView != null) errorView.setVisibility(View.GONE);
        if (webView == null) return;
        if (webView.getUrl() == null) webView.loadUrl(HOME_URL + pendingLaunchQuery);
        else webView.reload();
    }

    public void clearAppCache() {
        if (webView != null) {
            webView.clearCache(true);
            webView.clearHistory();
        }
        WebStorage.getInstance().deleteAllData();
        CookieManager.getInstance().flush();
        showShortMessage("缓存已清理");
    }

    public void performLightHaptic() {
        try {
            getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
        } catch (Exception ignored) {
        }
    }

    public void openAppSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
            startActivity(intent);
        } catch (Exception ignored) {
            showShortMessage("无法打开应用设置");
        }
    }

    public void openInstallPermissionSettings() {
        try {
            Intent intent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()))
                    : new Intent(Settings.ACTION_SECURITY_SETTINGS);
            startActivity(intent);
        } catch (Exception ignored) {
            openAppSettings();
        }
    }

    public void openNetworkSettings() {
        try {
            startActivity(new Intent(Settings.ACTION_WIRELESS_SETTINGS));
        } catch (Exception ignored) {
            showShortMessage("无法打开网络设置");
        }
    }

    public boolean isNetworkOnline() {
        return isOnline();
    }

    public String getWebViewUserAgent() {
        return lastMediaUserAgent == null ? "" : lastMediaUserAgent;
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String query = "";
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            if (text != null && !text.trim().isEmpty()) {
                String url = extractFirstUrl(text);
                query = url.isEmpty()
                        ? "?title=" + encode(firstNonEmpty(subject, text.trim())) + "&autofind=1"
                        : "?url=" + encode(url) + "&title=" + encode(firstNonEmpty(subject, inferTitleFromSharedText(text, url))) + "&autoplay=1";
            }
        } else if (Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) {
            Uri uri = intent.getData();
            if ("yunqi-video".equalsIgnoreCase(uri.getScheme())) {
                query = buildQueryFromUri(uri);
            } else {
                query = "?url=" + encode(uri.toString()) + "&autoplay=1";
            }
        }
        if (!query.isEmpty()) pendingLaunchQuery = query;
    }

    public void handleLaunchUri(Uri uri) {
        pendingLaunchQuery = buildQueryFromUri(uri);
        deliverLaunchParams();
    }

    private String buildQueryFromUri(Uri uri) {
        StringBuilder builder = new StringBuilder("?");
        appendQuery(builder, "url", firstNonEmpty(uri.getQueryParameter("url"), uri.getQueryParameter("text")));
        appendQuery(builder, "title", firstNonEmpty(uri.getQueryParameter("title"), uri.getQueryParameter("videoTitle"), uri.getQueryParameter("name")));
        appendQuery(builder, "episode", firstNonEmpty(uri.getQueryParameter("episode"), uri.getQueryParameter("ep")));
        appendQuery(builder, "platform", uri.getQueryParameter("platform"));
        appendQuery(builder, "autofind", uri.getQueryParameter("autofind"));
        appendQuery(builder, "autoplay", uri.getQueryParameter("autoplay"));
        return builder.length() > 1 ? builder.toString() : "";
    }

    private void appendQuery(StringBuilder builder, String key, String value) {
        if (value == null || value.trim().isEmpty()) return;
        if (builder.length() > 1) builder.append('&');
        builder.append(key).append('=').append(encode(value.trim()));
    }

    private String firstNonEmpty(String... values) {
        for (String value : values) {
            if (value != null && !value.trim().isEmpty()) return value.trim();
        }
        return "";
    }

    private String encode(String value) {
        return Uri.encode(value);
    }

    private String extractFirstUrl(String text) {
        if (text == null) return "";
        java.util.regex.Matcher matcher = java.util.regex.Pattern.compile("https?://[^\\s，。；、]+", java.util.regex.Pattern.CASE_INSENSITIVE).matcher(text);
        return matcher.find() ? matcher.group() : "";
    }

    private String inferTitleFromSharedText(String text, String url) {
        String value = text == null ? "" : text.replace(url == null ? "" : url, "").trim();
        value = value.replaceAll("[\\r\\n]+", " ").replaceAll("\\s+", " ").trim();
        return value.length() > 80 ? value.substring(0, 80) : value;
    }

    private void deliverLaunchParams() {
        if (pendingLaunchQuery == null || pendingLaunchQuery.isEmpty()) return;
        if (webView == null) return;
        String url = HOME_URL + pendingLaunchQuery;
        if (webView.getUrl() == null || webView.getUrl().startsWith(HOME_URL)) {
            webView.loadUrl(url);
        } else {
            webView.evaluateJavascript("location.href=" + JSONObject.quote(url), null);
        }
    }

    public void setPageLoading(boolean loading) {
        topProgress.setVisibility(loading ? View.VISIBLE : View.GONE);
        if (loading && errorView != null) errorView.setVisibility(View.GONE);
        if (!loading) {
            handler.postDelayed(() -> splashView.setVisibility(View.GONE), 180);
        }
    }

    public void showRecoverableError(String message) {
        if (errorView == null) return;
        String text = message == null || message.trim().isEmpty() ? "页面加载失败" : message.trim();
        errorView.setText(text + "\n\n点此重试");
        errorView.setVisibility(View.VISIBLE);
        splashView.setVisibility(View.GONE);
    }

    public void onWebMessage(String message) {
        if (BuildConfig.DEBUG) android.util.Log.d("YunqiVideo", message == null ? "" : message);
        if (message == null || message.trim().isEmpty()) return;
        try {
            JSONObject data = new JSONObject(message);
            String type = data.optString("type");
            if ("app:ready".equals(type)) {
                splashView.setVisibility(View.GONE);
                notifyNetworkState();
            } else if ("play:start".equals(type) || "player:reload".equals(type)) {
                playbackActive = true;
                clearCastMedia();
                setKeepScreenOn(true);
            } else if ("play:ready".equals(type)) {
                playbackActive = true;
                setKeepScreenOn(true);
            } else if ("player:exit".equals(type)) {
                playbackActive = false;
                clearCastMedia();
                setKeepScreenOn(false);
            }
        } catch (JSONException ignored) {
        }
    }

    public String startSystemCast(String payload) {
        String title = "当前视频";
        try {
            JSONObject data = new JSONObject(payload == null ? "{}" : payload);
            title = firstNonEmpty(data.optString("title"), data.optString("url"), title);
        } catch (JSONException ignored) {
        }
        String finalTitle = title;
        handler.post(() -> openCastSettings(finalTitle));
        return bridgeResponse(true, "已打开系统投屏，选择电视或投屏设备后返回播放。", "system_screen");
    }

    public String scanCastDevices() {
        if (dlnaCastManager == null) dlnaCastManager = new DlnaCastManager(this);
        return dlnaCastManager.scanDevices();
    }

    public String castToDevice(String payload) {
        if (dlnaCastManager == null) dlnaCastManager = new DlnaCastManager(this);
        return dlnaCastManager.castToDevice(buildCastPayload(payload));
    }

    public String stopCastDevice(String payload) {
        if (dlnaCastManager == null) dlnaCastManager = new DlnaCastManager(this);
        return dlnaCastManager.stopDevice(payload);
    }

    public String controlCastDevice(String payload) {
        if (dlnaCastManager == null) dlnaCastManager = new DlnaCastManager(this);
        return dlnaCastManager.controlDevice(payload);
    }

    public String getCastMedia() {
        try {
            JSONObject response = new JSONObject();
            response.put("ok", !lastMediaUrl.isEmpty());
            response.put("url", lastMediaUrl);
            response.put("mimeType", lastMediaMimeType);
            response.put("referer", lastMediaReferer);
            response.put("userAgent", lastMediaUserAgent);
            response.put("cookie", lastMediaCookie);
            return response.toString();
        } catch (JSONException ignored) {
            return "{\"ok\":false}";
        }
    }

    public void observeResourceRequest(String url, Map<String, String> headers) {
        if (url == null || url.trim().isEmpty()) return;
        String value = url.trim();
        if (!isLikelyMediaUrl(value)) return;
        String lower = value.toLowerCase(Locale.ROOT);
        if ((lower.contains(".ts") || lower.contains(".m4s")) && isPlaylistUrl(lastMediaUrl)) return;
        lastMediaUrl = value;
        lastMediaMimeType = guessMimeType(value);
        lastMediaReferer = firstNonEmpty(headerValue(headers, "referer"), lastMediaReferer);
        lastMediaUserAgent = firstNonEmpty(headerValue(headers, "user-agent"), lastMediaUserAgent);
        lastMediaCookie = firstNonEmpty(safeCookie(value), safeCookie(lastMediaReferer), lastMediaCookie);
        dispatchCastMediaCandidate();
    }

    public void injectPlaybackEndedHook() {
        evaluate(mediaHookScript("__yunqiTopMediaHook"));
    }

    public void notifyPlaybackEnded(String payload) {
        String detail = "{}";
        try {
            if (payload != null && !payload.trim().isEmpty()) detail = new JSONObject(payload).toString();
        } catch (JSONException ignored) {
        }
        evaluate("window.dispatchEvent(new CustomEvent('yunqi:playback-ended',{detail:" + detail + "}));");
    }

    public void notifyPlaybackProgress(String payload) {
        String detail = "{}";
        try {
            if (payload != null && !payload.trim().isEmpty()) detail = new JSONObject(payload).toString();
        } catch (JSONException ignored) {
        }
        evaluate("window.dispatchEvent(new CustomEvent('yunqi:playback-progress',{detail:" + detail + "}));");
    }

    public void seekPlayback(String payload) {
        int position = 0;
        try {
            JSONObject data = new JSONObject(payload == null ? "{}" : payload);
            position = Math.max(0, data.optInt("positionSeconds", data.optInt("position", 0)));
        } catch (JSONException ignored) {
        }
        if (position <= 0) return;
        String script = "(function(target){function seek(v){try{if(!v||v.__yunqiResumeApplied)return;var d=Number(v.duration)||0;if(d&&target>=d-20)return;v.currentTime=target;v.__yunqiResumeApplied=1;}catch(e){}}function scan(root){try{root.querySelectorAll('video').forEach(seek);}catch(e){}}scan(document);var c=0,t=setInterval(function(){scan(document);if(++c>24)clearInterval(t);},500);})(" + position + ");";
        evaluate(script);
    }

    private String mediaHookScript(String flagName) {
        return "(function(){if(window." + flagName + ")return;window." + flagName + "=1;var last=0;function progress(v,force){try{var d=Math.floor(Number(v.duration)||0),p=Math.floor(Number(v.currentTime)||0);if(d<=0||p<0)return;var now=Date.now();if(!force&&now-last<5000)return;last=now;YunqiVideoNative.playbackProgress(JSON.stringify({source:'video',url:location.href,positionSeconds:p,durationSeconds:d,time:now}));}catch(e){}}function report(v){try{var u=v&&(v.currentSrc||v.src);if(!u||/^blob:|^data:/i.test(u))return;YunqiVideoNative.reportMediaCandidate(JSON.stringify({source:'video',url:u,mimeType:v.type||'',referer:location.href,time:Date.now()}));}catch(e){}}function seekFromMessage(v,e){try{var data=e&&e.data||{};if((data.type||'')!=='yunqi:resume-seek')return;var target=Number(data.positionSeconds||data.position||0);if(target>0){var d=Number(v.duration)||0;if(!d||target<d-20){v.currentTime=target;v.__yunqiResumeApplied=1;}}}catch(x){}}function bind(v){if(!v||v.__yunqiMediaHook)return;v.__yunqiMediaHook=1;['loadedmetadata','loadeddata','canplay','play','playing','durationchange'].forEach(function(n){v.addEventListener(n,function(){report(v);progress(v,true);},{passive:true});});['timeupdate','pause'].forEach(function(n){v.addEventListener(n,function(){progress(v,n==='pause');},{passive:true});});v.addEventListener('ended',function(){progress(v,true);try{YunqiVideoNative.playbackEnded(JSON.stringify({source:'video',url:location.href,time:Date.now()}));}catch(e){}},{passive:true});window.addEventListener('message',function(e){seekFromMessage(v,e);});report(v);progress(v,true);}function scan(){try{document.querySelectorAll('video').forEach(bind);}catch(e){}}scan();setInterval(scan,1500);new MutationObserver(scan).observe(document.documentElement||document,{childList:true,subtree:true});})();";
    }

    public void reportMediaCandidate(String payload) {
        try {
            JSONObject data = new JSONObject(payload == null ? "{}" : payload);
            String url = firstNonEmpty(data.optString("url"), data.optString("src"), data.optString("currentSrc"));
            if (url.isEmpty() || url.startsWith("blob:") || url.startsWith("data:")) return;
            if (!isLikelyMediaUrl(url)) return;
            lastMediaUrl = url;
            lastMediaMimeType = firstNonEmpty(data.optString("mimeType"), data.optString("type"), guessMimeType(url));
            lastMediaReferer = firstNonEmpty(data.optString("referer"), data.optString("pageUrl"), lastMediaReferer);
            lastMediaUserAgent = firstNonEmpty(data.optString("userAgent"), lastMediaUserAgent);
            lastMediaCookie = firstNonEmpty(data.optString("cookie"), safeCookie(url), safeCookie(lastMediaReferer), lastMediaCookie);
            dispatchCastMediaCandidate();
        } catch (JSONException ignored) {
        }
    }

    private void dispatchCastMediaCandidate() {
        evaluate("window.dispatchEvent(new CustomEvent('yunqi:media-candidate',{detail:{url:" + JSONObject.quote(lastMediaUrl) + ",mimeType:" + JSONObject.quote(lastMediaMimeType) + ",referer:" + JSONObject.quote(lastMediaReferer) + ",userAgent:" + JSONObject.quote(lastMediaUserAgent) + ",cookie:" + JSONObject.quote(lastMediaCookie) + "}}));");
    }

    private void clearCastMedia() {
        lastMediaUrl = "";
        lastMediaMimeType = "";
        lastMediaReferer = "";
        lastMediaCookie = "";
    }

    private String buildCastPayload(String payload) {
        try {
            JSONObject data = new JSONObject(payload == null ? "{}" : payload);
            String mediaUrl = firstNonEmpty(data.optString("mediaUrl"), data.optString("directMediaUrl"), lastMediaUrl);
            String mimeType = firstNonEmpty(data.optString("mimeType"), lastMediaMimeType, guessMimeType(mediaUrl));
            String referer = firstNonEmpty(data.optString("referer"), lastMediaReferer, data.optString("playUrl"), data.optString("url"));
            String userAgent = firstNonEmpty(data.optString("userAgent"), lastMediaUserAgent);
            String cookie = firstNonEmpty(data.optString("cookie"), lastMediaCookie, safeCookie(mediaUrl));
            if (!mediaUrl.isEmpty()) {
                data.put("mediaUrl", mediaUrl);
                data.put("mimeType", mimeType);
                data.put("referer", referer);
                data.put("userAgent", userAgent);
                data.put("cookie", cookie);
                if (dlnaProxyServer == null) dlnaProxyServer = new DlnaProxyServer();
                data.put("proxyUrl", dlnaProxyServer.prepare(mediaUrl, mimeType, referer, userAgent, cookie));
            }
            return data.toString();
        } catch (Exception ignored) {
            return payload == null ? "{}" : payload;
        }
    }

    private String headerValue(Map<String, String> headers, String key) {
        if (headers == null || key == null) return "";
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            if (entry.getKey() != null && key.equalsIgnoreCase(entry.getKey())) return entry.getValue();
        }
        return "";
    }

    private String safeCookie(String url) {
        if (url == null || url.trim().isEmpty()) return "";
        try {
            return CookieManager.getInstance().getCookie(url);
        } catch (Exception ignored) {
            return "";
        }
    }

    private boolean isLikelyMediaUrl(String url) {
        String lower = url == null ? "" : url.toLowerCase(Locale.ROOT);
        return lower.contains(".m3u8")
                || lower.contains(".mp4")
                || lower.contains(".m4v")
                || lower.contains(".m4s")
                || lower.contains(".ts")
                || lower.contains(".flv")
                || lower.contains(".webm")
                || lower.contains(".mkv")
                || lower.contains("mime=video")
                || lower.contains("type=m3u8")
                || lower.contains("format=m3u8")
                || lower.contains("m3u8")
                || lower.contains("videoplayback")
                || lower.contains("bilivideo")
                || lower.contains("vurl=")
                || lower.contains("vkey=")
                || lower.contains("/hls/")
                || lower.contains("/video/");
    }

    private boolean isPlaylistUrl(String url) {
        String lower = url == null ? "" : url.toLowerCase(Locale.ROOT);
        return lower.contains(".m3u8") || lower.contains("type=m3u8");
    }

    private String guessMimeType(String url) {
        String lower = url == null ? "" : url.toLowerCase(Locale.ROOT);
        if (lower.contains(".m3u8") || lower.contains("type=m3u8")) return "application/vnd.apple.mpegurl";
        if (lower.contains(".mp4") || lower.contains(".m4s")) return "video/mp4";
        if (lower.contains(".m4v")) return "video/x-m4v";
        if (lower.contains(".ts")) return "video/mp2t";
        if (lower.contains(".flv")) return "video/x-flv";
        if (lower.contains(".webm")) return "video/webm";
        if (lower.contains(".mkv")) return "video/x-matroska";
        return "";
    }

    private void openCastSettings(String title) {
        try {
            Intent intent = new Intent(Settings.ACTION_CAST_SETTINGS);
            startActivity(intent);
            showShortMessage("选择电视或投屏设备");
        } catch (ActivityNotFoundException error) {
            try {
                Intent fallback = new Intent(Settings.ACTION_WIRELESS_SETTINGS);
                startActivity(fallback);
                showShortMessage("打开无线设置，选择投屏");
            } catch (ActivityNotFoundException ignored) {
                showShortMessage("当前设备没有系统投屏入口");
            }
        }
    }

    private void setKeepScreenOn(boolean keepScreenOn) {
        handler.post(() -> {
            Window window = getWindow();
            if (window == null) return;
            if (keepScreenOn) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    private void enterPipIfPlaying() {
        if (!playbackActive || customView == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            PictureInPictureParams params = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(16, 9))
                    .build();
            enterPictureInPictureMode(params);
        } catch (Exception ignored) {
        }
    }

    private String bridgeResponse(boolean ok, String message, String mode) {
        try {
            JSONObject response = new JSONObject();
            response.put("ok", ok);
            response.put("message", message == null ? "" : message);
            response.put("mode", mode == null ? "" : mode);
            return response.toString();
        } catch (JSONException ignored) {
            return ok ? "{\"ok\":true}" : "{\"ok\":false}";
        }
    }

    public void notifyNetworkState() {
        boolean online = isOnline();
        evaluate("window.dispatchEvent(new Event('" + (online ? "online" : "offline") + "'));window.YunqiVideoNativeState={online:" + online + "};");
        if (!online) showShortMessage("网络已断开，请检查连接");
    }

    private void notifyVisibility(boolean hidden) {
        evaluate("document.dispatchEvent(new Event('visibilitychange'));window.YunqiVideoNativeState=Object.assign(window.YunqiVideoNativeState||{},{hidden:" + hidden + "});");
    }

    private boolean isOnline() {
        ConnectivityManager manager = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (manager == null) return true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Network network = manager.getActiveNetwork();
            if (network == null) return false;
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            return capabilities != null && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        }
        NetworkInfo info = manager.getActiveNetworkInfo();
        return info != null && info.isConnected();
    }

    private void callWebBack(ValueCallback<Boolean> callback) {
        if (webView == null) {
            callback.onReceiveValue(false);
            return;
        }
        webView.evaluateJavascript("Boolean(window.YunqiVideoApp && window.YunqiVideoApp.back && window.YunqiVideoApp.back())", value -> callback.onReceiveValue("true".equals(value)));
    }

    public void evaluate(String script) {
        if (webView == null) return;
        handler.post(() -> webView.evaluateJavascript(script, null));
    }

    private DownloadListener createDownloadListener() {
        return (url, userAgent, contentDisposition, mimetype, contentLength) -> openExternal(url);
    }

    public void openExternal(String url) {
        if (enqueueUpdateDownload(url)) return;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            startActivity(intent);
        } catch (ActivityNotFoundException ignored) {
            showShortMessage("无法打开该链接");
        }
    }

    private boolean enqueueUpdateDownload(String url) {
        String value = url == null ? "" : url.trim();
        if (value.isEmpty()) return false;
        String lower = value.toLowerCase(Locale.ROOT);
        if (!lower.contains("/downloads/") && !lower.endsWith(".apk")) return false;
        try {
            DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (manager == null) return false;
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(value));
            request.setTitle("云栖视频更新包");
            request.setDescription("正在下载新版 APK，完成后点击通知安装。");
            request.setMimeType("application/vnd.android.package-archive");
            request.setAllowedOverMetered(true);
            request.setAllowedOverRoaming(true);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "yunqi-video-update.apk");
            updateDownloadId = manager.enqueue(request);
            registerDownloadReceiver();
            pollDownloadProgress();
            showShortMessage("已开始下载更新包");
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void registerDownloadReceiver() {
        if (downloadReceiverRegistered) return;
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        ContextCompat.registerReceiver(this, downloadReceiver, filter, ContextCompat.RECEIVER_EXPORTED);
        downloadReceiverRegistered = true;
    }

    private void unregisterDownloadReceiver() {
        if (!downloadReceiverRegistered) return;
        unregisterReceiver(downloadReceiver);
        downloadReceiverRegistered = false;
    }

    private void pollDownloadProgress() {
        if (updateDownloadId <= 0) return;
        DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
        if (manager == null) return;
        DownloadManager.Query query = new DownloadManager.Query().setFilterById(updateDownloadId);
        try (Cursor cursor = manager.query(query)) {
            if (cursor == null || !cursor.moveToFirst()) return;
            int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            long downloaded = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
            long total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
            if (status == DownloadManager.STATUS_RUNNING || status == DownloadManager.STATUS_PENDING || status == DownloadManager.STATUS_PAUSED) {
                int percent = total > 0 ? Math.min(100, Math.round(downloaded * 100f / total)) : 0;
                evaluate("window.dispatchEvent(new CustomEvent('yunqi:update-progress',{detail:{status:'downloading',percent:" + percent + ",downloaded:" + downloaded + ",total:" + total + "}}));");
                handler.postDelayed(downloadProgressRunnable, 1200);
            }
        } catch (Exception ignored) {
        }
    }

    private void handleDownloadComplete(long id) {
        DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
        if (manager == null) return;
        Uri uri = manager.getUriForDownloadedFile(id);
        evaluate("window.dispatchEvent(new CustomEvent('yunqi:update-progress',{detail:{status:'complete',percent:100}}));");
        showShortMessage("更新包下载完成，正在打开安装界面");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            showShortMessage("请允许安装未知应用后再安装更新包");
            openInstallPermissionSettings();
            return;
        }
        if (uri == null) return;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception ignored) {
            openExternal(uri.toString());
        }
    }

    public void showShortMessage(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }

    private void registerNetworkReceiver() {
        if (receiverRegistered) return;
        IntentFilter filter = new IntentFilter(ConnectivityManager.CONNECTIVITY_ACTION);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(networkReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(networkReceiver, filter);
        }
        receiverRegistered = true;
    }

    private void unregisterNetworkReceiver() {
        if (!receiverRegistered) return;
        unregisterReceiver(networkReceiver);
        receiverRegistered = false;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private class YunqiChromeClient extends WebChromeClient {
        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            topProgress.setProgress(newProgress);
            topProgress.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (customView != null) {
                callback.onCustomViewHidden();
                return;
            }
            customView = view;
            customViewCallback = callback;
            root.addView(customView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            webContainer.setVisibility(View.GONE);
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            enterImmersive();
        }

        @Override
        public void onHideCustomView() {
            hideCustomView();
        }
    }

    private void hideCustomView() {
        if (customView == null) return;
        root.removeView(customView);
        customView = null;
        if (customViewCallback != null) customViewCallback.onCustomViewHidden();
        customViewCallback = null;
        webContainer.setVisibility(View.VISIBLE);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        exitImmersive();
    }

    private void enterImmersive() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
    }

    private void exitImmersive() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) controller.show(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
        }
        configureWindow();
    }
}
