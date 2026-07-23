package com.yunqi.video.app;

import android.webkit.JavascriptInterface;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class NativeBridge {
    private static final String PUBLIC_API_BASE_URL = BuildConfig.APP_BASE_URL;
    private static final int NETWORK_TIMEOUT_MS = 20000;
    private final WeakReference<MainActivity> activityRef;

    public NativeBridge(MainActivity activity) {
        this.activityRef = new WeakReference<>(activity);
    }

    @JavascriptInterface
    public void postMessage(String message) {
        MainActivity activity = activityRef.get();
        if (activity == null) return;
        activity.runOnUiThread(() -> activity.onWebMessage(message));
    }

    @JavascriptInterface
    public void playbackEnded(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return;
        activity.runOnUiThread(() -> activity.notifyPlaybackEnded(payload));
    }

    @JavascriptInterface
    public void playbackProgress(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return;
        activity.runOnUiThread(() -> activity.notifyPlaybackProgress(payload));
    }

    @JavascriptInterface
    public String seekPlayback(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        activity.runOnUiThread(() -> activity.seekPlayback(payload));
        return "{\"ok\":true}";
    }

    @JavascriptInterface
    public void reportMediaCandidate(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return;
        activity.runOnUiThread(() -> activity.reportMediaCandidate(payload));
    }

    @JavascriptInterface
    public String request(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");

        HttpURLConnection connection = null;
        String requestUrl = "";
        try {
            JSONObject request = new JSONObject(payload == null ? "{}" : payload);
            requestUrl = resolveRequestUrl(request.optString("url", ""));
            if (requestUrl.isEmpty()) return errorResponse("", "不支持的接口地址。");

            String method = request.optString("method", "GET").trim().toUpperCase(Locale.ROOT);
            if (method.isEmpty()) method = "GET";

            connection = (HttpURLConnection) new URL(requestUrl).openConnection();
            connection.setConnectTimeout(NETWORK_TIMEOUT_MS);
            connection.setReadTimeout(NETWORK_TIMEOUT_MS);
            connection.setUseCaches(false);
            connection.setDoInput(true);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod(method);

            JSONObject headers = request.optJSONObject("headers");
            if (headers != null) {
                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    String value = headers.optString(key, "").trim();
                    if (!key.trim().isEmpty() && !value.isEmpty()) {
                        connection.setRequestProperty(key, value);
                    }
                }
            }

            String body = request.has("body") ? request.optString("body", "") : "";
            if (!body.isEmpty() && !"GET".equals(method) && !"HEAD".equals(method)) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream outputStream = connection.getOutputStream()) {
                    outputStream.write(bytes);
                }
            }

            int status = connection.getResponseCode();
            String responseBody = readText(status >= 400 ? connection.getErrorStream() : connection.getInputStream());
            JSONObject response = new JSONObject();
            response.put("ok", status >= 200 && status < 300);
            response.put("status", status);
            response.put("body", responseBody);
            response.put("contentType", connection.getContentType() == null ? "" : connection.getContentType());

            JSONObject responseHeaders = new JSONObject();
            for (Map.Entry<String, List<String>> entry : connection.getHeaderFields().entrySet()) {
                if (entry.getKey() == null || entry.getValue() == null || entry.getValue().isEmpty()) continue;
                responseHeaders.put(entry.getKey(), String.join(", ", entry.getValue()));
            }
            response.put("headers", responseHeaders);
            return response.toString();
        } catch (Exception error) {
            return errorResponse(requestUrl, requestUrl.isEmpty() ? "无法连接服务器。" : "无法连接服务器：" + requestUrl);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    @JavascriptInterface
    public String getAppInfo() {
        MainActivity activity = activityRef.get();
        try {
            JSONObject response = new JSONObject();
            response.put("ok", true);
            response.put("platform", "android");
            response.put("packageName", BuildConfig.APPLICATION_ID);
            response.put("versionName", BuildConfig.VERSION_NAME == null ? "" : BuildConfig.VERSION_NAME.replace("-debug", ""));
            response.put("rawVersionName", BuildConfig.VERSION_NAME == null ? "" : BuildConfig.VERSION_NAME);
            response.put("versionCode", BuildConfig.VERSION_CODE);
            response.put("debug", BuildConfig.DEBUG);
            response.put("sdkInt", Build.VERSION.SDK_INT);
            response.put("device", ((Build.MANUFACTURER == null ? "" : Build.MANUFACTURER) + " " + (Build.MODEL == null ? "" : Build.MODEL)).trim());
            response.put("webView", activity == null ? "" : activity.getWebViewUserAgent());
            response.put("online", activity == null || activity.isNetworkOnline());
            return response.toString();
        } catch (Exception ignored) {
            return "{\"ok\":false}";
        }
    }

    @JavascriptInterface
    public String openUrl(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "App is not available.");
        try {
            String url = payload == null ? "" : payload.trim();
            if (url.startsWith("{")) {
                JSONObject request = new JSONObject(url);
                url = request.optString("url", "");
            }
            String finalUrl = url;
            if (finalUrl.isEmpty()) return errorResponse("", "Download URL is empty.");
            activity.runOnUiThread(() -> activity.openExternal(finalUrl));
            JSONObject response = new JSONObject();
            response.put("ok", true);
            response.put("url", finalUrl);
            return response.toString();
        } catch (Exception error) {
            return errorResponse("", "Unable to open download URL.");
        }
    }

    @JavascriptInterface
    public String copyText(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        try {
            JSONObject request = new JSONObject(payload == null ? "{}" : payload);
            String text = request.optString("text", "");
            ClipboardManager manager = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
            if (manager != null) manager.setPrimaryClip(ClipData.newPlainText("云栖Video", text));
            activity.runOnUiThread(() -> activity.showShortMessage("已复制"));
            JSONObject response = new JSONObject();
            response.put("ok", true);
            return response.toString();
        } catch (Exception error) {
            return errorResponse("", "复制失败。");
        }
    }

    @JavascriptInterface
    public String readClipboard(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        try {
            ClipboardManager manager = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
            CharSequence text = manager != null && manager.hasPrimaryClip() && manager.getPrimaryClip() != null && manager.getPrimaryClip().getItemCount() > 0
                    ? manager.getPrimaryClip().getItemAt(0).coerceToText(activity)
                    : "";
            JSONObject response = new JSONObject();
            response.put("ok", true);
            response.put("text", text == null ? "" : text.toString());
            return response.toString();
        } catch (Exception error) {
            return errorResponse("", "读取剪贴板失败。");
        }
    }

    @JavascriptInterface
    public String clearCache(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        activity.runOnUiThread(activity::clearAppCache);
        try {
            JSONObject response = new JSONObject();
            response.put("ok", true);
            return response.toString();
        } catch (Exception error) {
            return "{\"ok\":true}";
        }
    }

    @JavascriptInterface
    public String haptic(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        activity.runOnUiThread(activity::performLightHaptic);
        return "{\"ok\":true}";
    }

    @JavascriptInterface
    public String openSettings(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        try {
            JSONObject request = new JSONObject(payload == null ? "{}" : payload);
            String type = request.optString("type", "app");
            activity.runOnUiThread(() -> {
                if ("network".equals(type)) activity.openNetworkSettings();
                else if ("install".equals(type)) activity.openInstallPermissionSettings();
                else activity.openAppSettings();
            });
            return "{\"ok\":true}";
        } catch (Exception error) {
            return errorResponse("", "打开设置失败。");
        }
    }

    @JavascriptInterface
    public String shareText(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        try {
            JSONObject request = new JSONObject(payload == null ? "{}" : payload);
            String text = request.optString("text", "");
            String title = request.optString("title", "分享视频");
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            send.putExtra(Intent.EXTRA_TEXT, text);
            activity.startActivity(Intent.createChooser(send, title));
            JSONObject response = new JSONObject();
            response.put("ok", true);
            return response.toString();
        } catch (Exception error) {
            return errorResponse("", "分享失败。");
        }
    }

    @JavascriptInterface
    public String startCast(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        return activity.startSystemCast(payload);
    }

    @JavascriptInterface
    public String scanCastDevices(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        return activity.scanCastDevices();
    }

    @JavascriptInterface
    public String castToDevice(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        return activity.castToDevice(payload);
    }

    @JavascriptInterface
    public String getCastMedia(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        return activity.getCastMedia();
    }

    @JavascriptInterface
    public String stopCast(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        return activity.stopCastDevice(payload);
    }

    @JavascriptInterface
    public String controlCast(String payload) {
        MainActivity activity = activityRef.get();
        if (activity == null) return errorResponse("", "应用不可用，请重新打开后再试。");
        return activity.controlCastDevice(payload);
    }

    private String resolveRequestUrl(String rawUrl) {
        String value = rawUrl == null ? "" : rawUrl.trim();
        if (value.isEmpty()) return "";
        if (value.startsWith("/api/")) return PUBLIC_API_BASE_URL + value;
        if ("/health".equals(value) || value.startsWith("/health?")) return PUBLIC_API_BASE_URL + value;
        if (value.startsWith(PUBLIC_API_BASE_URL + "/api/")) return value;
        if ((PUBLIC_API_BASE_URL + "/health").equals(value) || value.startsWith(PUBLIC_API_BASE_URL + "/health?")) return value;
        return "";
    }

    private String readText(InputStream inputStream) throws Exception {
        if (inputStream == null) return "";
        StringBuilder builder = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(inputStream, StandardCharsets.UTF_8))) {
            char[] buffer = new char[2048];
            int count;
            while ((count = reader.read(buffer)) != -1) {
                builder.append(buffer, 0, count);
            }
        }
        return builder.toString();
    }

    private String errorResponse(String requestUrl, String message) {
        try {
            JSONObject response = new JSONObject();
            response.put("ok", false);
            response.put("status", 0);
            response.put("networkError", true);
            response.put("url", requestUrl == null ? "" : requestUrl);
            response.put("message", message == null ? "请求失败。" : message);
            response.put("body", "");
            response.put("contentType", "");
            response.put("headers", new JSONObject());
            return response.toString();
        } catch (Exception ignored) {
            return "{\"ok\":false,\"status\":0,\"networkError\":true,\"message\":\"请求失败。\"}";
        }
    }

    /**
     * 任务 21.1 / R8.15：返回 Android 12+ 的动态主色。
     * Android 11 及以下返回 null（前端把它视作 no-op，不替换 --accent）。
     */
    @JavascriptInterface
    public String getDynamicColor() {
        String validation = BridgeMethodSpec.validate("getDynamicColor", null);
        if (validation != null) return BridgeMethodSpec.errorJson(validation, "");
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null;
        try {
            MainActivity activity = activityRef.get();
            if (activity == null) return null;
            int primary = activity.getColor(android.R.color.system_accent1_500);
            return String.format(
                Locale.ROOT,
                "{\"primary\":\"#%06X\",\"onPrimary\":\"#FFFFFF\"}",
                primary & 0x00FFFFFF
            );
        } catch (Exception ignored) {
            return null;
        }
    }

    /**
     * 任务 5.1 / R6.3：客户端错误上报通道。
     * 把消息原样转发给前端 fetch /api/client-errors 不便（受 SOP 限制时由前端发请求），
     * 这里的入口主要用于 AppWebViewClient 拦截非白名单导航时的内部上报。
     */
    @JavascriptInterface
    public void reportClientError(String payload) {
        String validation = BridgeMethodSpec.validate("reportClientError", payload);
        if (validation != null) return;
        MainActivity activity = activityRef.get();
        if (activity == null) return;
        activity.runOnUiThread(() -> activity.evaluate(
            "try{fetch('/api/client-errors',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:" +
                JSONObject.quote(payload == null ? "{}" : payload) +
            "})}catch(_){}"));
    }
}
