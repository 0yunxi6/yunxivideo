package com.yunqi.video.app;

import android.text.TextUtils;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class DlnaProxyServer {
    private static final int CONNECT_TIMEOUT_MS = 12_000;
    private static final int READ_TIMEOUT_MS = 30_000;
    private static final int SOCKET_TIMEOUT_MS = 30_000;
    private static final int BUFFER_SIZE = 64 * 1024;
    private static final int MAX_REDIRECTS = 6;
    private static final int MAX_PLAYLIST_BYTES = 4 * 1024 * 1024;
    private static final int MAX_SESSION_TARGETS = 12_000;
    private static final long SESSION_TTL_MS = 6L * 60L * 60L * 1000L;
    private static final long SESSION_IDLE_TIMEOUT_MS = 60L * 60L * 1000L;
    private static final String DEFAULT_USER_AGENT = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36";

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private volatile ServerSocket serverSocket;
    private volatile String host = "";
    private volatile int port = 0;
    private volatile ProxySession session;

    public synchronized String prepare(String url, String mimeType, String referer, String userAgent, String cookie) throws Exception {
        return prepare(url, mimeType, referer, userAgent, cookie, "");
    }

    public synchronized String prepare(String url, String mimeType, String referer, String userAgent, String cookie, String rendererHost) throws Exception {
        if (!DlnaCastManager.isCastableParserOutput(url)) {
            throw new IllegalArgumentException("A parsed media URL is required for casting");
        }
        URL root = requireHttpUrl(url);
        ensureStarted(rendererHost);
        ProxySession next = new ProxySession(root, mimeType, referer, userAgent, cookie);
        session = next;
        return localUrl(next, next.register(root));
    }

    public synchronized void stop() {
        session = null;
        ServerSocket current = serverSocket;
        serverSocket = null;
        try {
            if (current != null) current.close();
        } catch (Exception ignored) {
        }
        host = "";
        port = 0;
    }

    private void ensureStarted(String rendererHost) throws Exception {
        host = localIpv4(rendererHost);
        if (serverSocket != null && !serverSocket.isClosed()) return;
        ServerSocket next = new ServerSocket(0, 50, InetAddress.getByName("0.0.0.0"));
        serverSocket = next;
        port = next.getLocalPort();
        executor.execute(() -> acceptLoop(next));
    }

    private void acceptLoop(ServerSocket listeningSocket) {
        while (!listeningSocket.isClosed() && serverSocket == listeningSocket) {
            try {
                Socket socket = listeningSocket.accept();
                executor.execute(() -> handle(socket));
            } catch (Exception ignored) {
            }
        }
    }

    private String baseUrl() {
        return "http://" + host + ":" + port;
    }

    private String localUrl(ProxySession activeSession, String targetId) {
        return baseUrl() + "/media/" + activeSession.token + "/" + targetId;
    }

    private void handle(Socket socket) {
        try (Socket closeable = socket) {
            closeable.setSoTimeout(SOCKET_TIMEOUT_MS);
            BufferedReader reader = new BufferedReader(new InputStreamReader(closeable.getInputStream(), StandardCharsets.ISO_8859_1));
            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.trim().isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].trim().toUpperCase(Locale.ROOT);
            String rawPath = parts[1].trim();
            Map<String, String> requestHeaders = new LinkedHashMap<>();
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                int index = line.indexOf(':');
                if (index > 0) requestHeaders.put(line.substring(0, index).trim().toLowerCase(Locale.ROOT), line.substring(index + 1).trim());
            }
            OutputStream output = closeable.getOutputStream();
            if ("OPTIONS".equals(method)) {
                sendOptions(output);
                return;
            }
            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                sendText(output, 405, "Method Not Allowed", "", method);
                return;
            }
            ProxyTarget target = resolveTarget(rawPath);
            if (target == null) {
                sendText(output, 404, "Not Found", "", method);
                return;
            }
            String range;
            try {
                range = normalizeRange(requestHeaders.get("range"));
            } catch (IllegalArgumentException invalidRange) {
                sendHeaders(output, 416, "Range Not Satisfiable", "text/plain", 0, null, true);
                output.flush();
                return;
            }
            streamTarget(output, target.session, target.url, range, method);
        } catch (Exception ignored) {
        }
    }

    private ProxyTarget resolveTarget(String rawPath) {
        try {
            String path = new URI(rawPath).getPath();
            if (path == null) return null;
            String[] parts = path.split("/");
            if (parts.length != 4 || !"media".equals(parts[1])) return null;
            ProxySession active = session;
            if (active == null || !active.isActive() || !active.token.equals(parts[2])) return null;
            URL target = active.lookup(parts[3]);
            if (target == null) return null;
            active.touch();
            return new ProxyTarget(active, target);
        } catch (Exception ignored) {
            return null;
        }
    }

    private void streamTarget(OutputStream clientOutput, ProxySession activeSession, URL target, String range, String method) throws Exception {
        Upstream upstream = null;
        try {
            String upstreamRange = isPlaylist(target.toString(), mimeFromUrl(target.toString()))
                    || (target.toString().equals(activeSession.rootUrl.toString()) && isPlaylist(target.toString(), activeSession.mimeType))
                    ? ""
                    : range;
            upstream = openUpstream(activeSession, target, upstreamRange, method);
            if ("HEAD".equals(method) && (upstream.status == 405 || upstream.status == 501)) {
                upstream.close();
                upstream = openUpstream(activeSession, target, upstreamRange, "GET");
            }

            int status = upstream.status;
            HttpURLConnection connection = upstream.connection;
            String contentType = firstNonEmpty(
                    connection.getContentType(),
                    mimeFromUrl(upstream.finalUrl.toString()),
                    target.toString().equals(activeSession.rootUrl.toString()) ? activeSession.mimeType : ""
            );
            if (status >= 200 && status < 300 && isPlaylist(upstream.finalUrl.toString(), contentType)) {
                if ("HEAD".equals(method)) {
                    sendHeaders(clientOutput, 200, "OK", "application/vnd.apple.mpegurl", -1, null, false);
                    clientOutput.flush();
                    return;
                }
                String playlist = readText(openBody(connection, status), MAX_PLAYLIST_BYTES);
                String rewritten = rewritePlaylist(activeSession, playlist, upstream.finalUrl);
                byte[] bytes = rewritten.getBytes(StandardCharsets.UTF_8);
                sendHeaders(clientOutput, 200, "OK", "application/vnd.apple.mpegurl", bytes.length, null, false);
                clientOutput.write(bytes);
                clientOutput.flush();
                return;
            }

            long length = contentLength(connection);
            String contentRange = connection.getHeaderField("Content-Range");
            sendHeaders(clientOutput, status, reason(status), contentType, length, contentRange, true);
            if (!"HEAD".equals(method)) {
                InputStream body = openBodyOrNull(connection, status);
                if (body != null) copy(body, clientOutput);
            }
            clientOutput.flush();
        } finally {
            if (upstream != null) upstream.close();
        }
    }

    private Upstream openUpstream(ProxySession activeSession, URL initialUrl, String range, String method) throws Exception {
        URL current = initialUrl;
        for (int redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
            requireHttpUrl(current.toString());
            HttpURLConnection connection = (HttpURLConnection) current.openConnection();
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod(method);
            connection.setUseCaches(false);
            connection.setRequestProperty("User-Agent", firstNonEmpty(activeSession.userAgent, DEFAULT_USER_AGENT));
            connection.setRequestProperty("Accept", "*/*");
            connection.setRequestProperty("Accept-Encoding", "identity");
            connection.setRequestProperty("Connection", "close");
            if (!TextUtils.isEmpty(activeSession.referer)) connection.setRequestProperty("Referer", activeSession.referer);
            if (!TextUtils.isEmpty(activeSession.cookie)) connection.setRequestProperty("Cookie", activeSession.cookie);
            if (!TextUtils.isEmpty(range)) connection.setRequestProperty("Range", range);
            int status = connection.getResponseCode();
            if (!isRedirect(status)) return new Upstream(connection, current, status);
            String location = connection.getHeaderField("Location");
            if (TextUtils.isEmpty(location)) return new Upstream(connection, current, status);
            URL redirected = requireHttpUrl(new URL(current, location).toString());
            connection.disconnect();
            current = redirected;
        }
        throw new IllegalStateException("Too many media redirects");
    }

    private boolean isRedirect(int status) {
        return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
    }

    private InputStream openBody(HttpURLConnection connection, int status) throws Exception {
        InputStream body = openBodyOrNull(connection, status);
        if (body == null) throw new IllegalStateException("Upstream response has no body");
        return body;
    }

    private InputStream openBodyOrNull(HttpURLConnection connection, int status) throws Exception {
        InputStream body = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        return body == null ? null : new BufferedInputStream(body);
    }

    private String rewritePlaylist(ProxySession activeSession, String playlist, URL playlistUrl) throws Exception {
        if (playlist.startsWith("\uFEFF")) playlist = playlist.substring(1);
        StringBuilder builder = new StringBuilder();
        String[] lines = playlist.split("\\r?\\n", -1);
        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.contains("URI=\"")) {
                builder.append(rewriteAttributeUri(activeSession, line, playlistUrl, '\"')).append('\n');
            } else if (trimmed.contains("URI='")) {
                builder.append(rewriteAttributeUri(activeSession, line, playlistUrl, '\'')).append('\n');
            } else if (trimmed.startsWith("#") || trimmed.isEmpty()) {
                builder.append(line).append('\n');
            } else {
                builder.append(proxyResource(activeSession, playlistUrl, trimmed)).append('\n');
            }
        }
        return builder.toString();
    }

    private String rewriteAttributeUri(ProxySession activeSession, String line, URL base, char quote) throws Exception {
        String marker = "URI=" + quote;
        StringBuilder builder = new StringBuilder();
        int cursor = 0;
        while (cursor < line.length()) {
            int start = line.indexOf(marker, cursor);
            if (start < 0) {
                builder.append(line.substring(cursor));
                break;
            }
            int valueStart = start + marker.length();
            int end = line.indexOf(quote, valueStart);
            if (end < valueStart) throw new IllegalArgumentException("Malformed HLS URI attribute");
            builder.append(line, cursor, valueStart);
            builder.append(proxyResource(activeSession, base, line.substring(valueStart, end)));
            cursor = end;
        }
        return builder.toString();
    }

    private String proxyResource(ProxySession activeSession, URL base, String value) throws Exception {
        String trimmed = value == null ? "" : value.trim();
        if (trimmed.startsWith("data:")) return trimmed;
        URL resolved = requireHttpUrl(new URL(base, trimmed).toString());
        return localUrl(activeSession, activeSession.register(resolved));
    }

    private void sendText(OutputStream outputStream, int status, String reason, String body, String method) throws Exception {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        sendHeaders(outputStream, status, reason, "text/plain; charset=utf-8", bytes.length, null, false);
        if (!"HEAD".equals(method)) outputStream.write(bytes);
        outputStream.flush();
    }

    private void sendOptions(OutputStream outputStream) throws Exception {
        String headers = "HTTP/1.1 204 No Content\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n"
                + "Access-Control-Allow-Headers: Range, User-Agent, Accept, Origin\r\n"
                + "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n"
                + "Connection: close\r\n\r\n";
        outputStream.write(headers.getBytes(StandardCharsets.ISO_8859_1));
        outputStream.flush();
    }

    private void sendHeaders(OutputStream outputStream, int status, String reason, String contentType, long contentLength, String contentRange, boolean rangeable) throws Exception {
        StringBuilder headers = new StringBuilder();
        headers.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
        headers.append("Content-Type: ").append(firstNonEmpty(contentType, "application/octet-stream")).append("\r\n");
        if (contentLength >= 0) headers.append("Content-Length: ").append(contentLength).append("\r\n");
        if (!TextUtils.isEmpty(contentRange)) headers.append("Content-Range: ").append(contentRange).append("\r\n");
        if (rangeable) headers.append("Accept-Ranges: bytes\r\n");
        headers.append("transferMode.dlna.org: Streaming\r\n");
        headers.append("contentFeatures.dlna.org: DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000\r\n");
        headers.append("realTimeInfo.dlna.org: DLNA.ORG_TLAG=*\r\n");
        headers.append("Server: YunqiVideo DLNA Proxy\r\n");
        headers.append("Cache-Control: no-cache\r\n");
        headers.append("Pragma: no-cache\r\n");
        headers.append("Access-Control-Allow-Origin: *\r\n");
        headers.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n");
        headers.append("Connection: close\r\n\r\n");
        outputStream.write(headers.toString().getBytes(StandardCharsets.ISO_8859_1));
    }

    private void copy(InputStream inputStream, OutputStream outputStream) throws Exception {
        try (InputStream input = inputStream) {
            byte[] buffer = new byte[BUFFER_SIZE];
            int count;
            while ((count = input.read(buffer)) != -1) outputStream.write(buffer, 0, count);
        }
    }

    private String readText(InputStream inputStream, int maxBytes) throws Exception {
        try (InputStream input = inputStream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int total = 0;
            int count;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > maxBytes) throw new IllegalStateException("HLS playlist is too large");
                output.write(buffer, 0, count);
            }
            return output.toString("UTF-8");
        }
    }

    private boolean isPlaylist(String url, String contentType) {
        String lowerUrl = url == null ? "" : url.toLowerCase(Locale.ROOT);
        String lowerType = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);
        return lowerUrl.contains(".m3u8") || lowerUrl.contains("type=m3u8") || lowerType.contains("mpegurl") || lowerType.contains("vnd.apple");
    }

    private String mimeFromUrl(String url) {
        String lower = url == null ? "" : url.toLowerCase(Locale.ROOT);
        if (lower.contains(".m3u8") || lower.contains("type=m3u8")) return "application/vnd.apple.mpegurl";
        if (lower.contains(".mp4") || lower.contains(".m4s")) return "video/mp4";
        if (lower.contains(".m4v")) return "video/x-m4v";
        if (lower.contains(".webm")) return "video/webm";
        if (lower.contains(".mkv")) return "video/x-matroska";
        if (lower.contains(".flv")) return "video/x-flv";
        if (lower.contains(".ts")) return "video/mp2t";
        return "";
    }

    private String normalizeRange(String value) {
        if (value == null || value.trim().isEmpty()) return "";
        String normalized = value.trim();
        if (!normalized.matches("(?i)bytes=(?:\\d+-\\d*|-\\d+)")) {
            throw new IllegalArgumentException("Invalid byte range");
        }
        return normalized;
    }

    private URL requireHttpUrl(String value) throws Exception {
        if (value == null || value.trim().isEmpty()) throw new IllegalArgumentException("Media URL is empty");
        URL url = new URL(value.trim());
        String scheme = url.getProtocol() == null ? "" : url.getProtocol().toLowerCase(Locale.ROOT);
        if (!"http".equals(scheme) && !"https".equals(scheme)) throw new IllegalArgumentException("Unsupported media URL scheme");
        if (TextUtils.isEmpty(url.getHost()) || !TextUtils.isEmpty(url.getUserInfo())) throw new IllegalArgumentException("Invalid media URL host");
        return url;
    }

    private String localIpv4(String rendererHost) throws Exception {
        if (rendererHost != null && !rendererHost.trim().isEmpty()) {
            try (DatagramSocket route = new DatagramSocket()) {
                route.connect(InetAddress.getByName(rendererHost.trim()), 9);
                InetAddress selected = route.getLocalAddress();
                if (selected instanceof Inet4Address && !selected.isAnyLocalAddress() && !selected.isLoopbackAddress()) {
                    return selected.getHostAddress();
                }
            } catch (Exception ignored) {
            }
        }

        String fallback = "";
        for (NetworkInterface item : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (!item.isUp() || item.isLoopback()) continue;
            String name = item.getName() == null ? "" : item.getName().toLowerCase(Locale.ROOT);
            for (InetAddress address : Collections.list(item.getInetAddresses())) {
                if (!(address instanceof Inet4Address) || address.isLoopbackAddress() || address.isLinkLocalAddress()) continue;
                String hostAddress = address.getHostAddress();
                if (name.startsWith("wlan") || name.startsWith("eth") || name.startsWith("ap")) return hostAddress;
                if (fallback.isEmpty() && !name.startsWith("rmnet") && !name.startsWith("ccmni") && !name.startsWith("tun") && !name.startsWith("ppp") && !name.startsWith("p2p")) {
                    fallback = hostAddress;
                }
            }
        }
        if (!fallback.isEmpty()) return fallback;
        throw new IllegalStateException("No Wi-Fi address is available for casting");
    }

    private String firstNonEmpty(String... values) {
        for (String value : values) {
            if (value != null && !value.trim().isEmpty()) return value.trim();
        }
        return "";
    }

    private long contentLength(HttpURLConnection connection) {
        String value = connection.getHeaderField("Content-Length");
        if (value == null) return -1L;
        try {
            return Long.parseLong(value);
        } catch (NumberFormatException ignored) {
            return -1L;
        }
    }

    private String reason(int status) {
        switch (status) {
            case 200: return "OK";
            case 204: return "No Content";
            case 206: return "Partial Content";
            case 301: return "Moved Permanently";
            case 302: return "Found";
            case 304: return "Not Modified";
            case 400: return "Bad Request";
            case 401: return "Unauthorized";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 405: return "Method Not Allowed";
            case 416: return "Range Not Satisfiable";
            case 429: return "Too Many Requests";
            case 500: return "Upstream Error";
            case 502: return "Bad Gateway";
            case 503: return "Service Unavailable";
            case 504: return "Gateway Timeout";
            default: return status >= 400 ? "Upstream Error" : "OK";
        }
    }

    private static final class ProxySession {
        final String token = UUID.randomUUID().toString().replace("-", "");
        final URL rootUrl;
        final String mimeType;
        final String referer;
        final String userAgent;
        final String cookie;
        final long expiresAt = System.currentTimeMillis() + SESSION_TTL_MS;
        final LinkedHashMap<String, URL> targets = new LinkedHashMap<>();
        final LinkedHashMap<String, String> idsByUrl = new LinkedHashMap<>();
        volatile long lastAccessAt = System.currentTimeMillis();

        ProxySession(URL rootUrl, String mimeType, String referer, String userAgent, String cookie) {
            this.rootUrl = rootUrl;
            this.mimeType = mimeType == null ? "" : mimeType.trim();
            this.referer = referer == null ? "" : referer.trim();
            this.userAgent = userAgent == null ? "" : userAgent.trim();
            this.cookie = cookie == null ? "" : cookie.trim();
        }

        synchronized String register(URL url) {
            String key = url.toString();
            String existing = idsByUrl.get(key);
            if (existing != null) return existing;
            if (targets.size() >= MAX_SESSION_TARGETS) throw new IllegalStateException("Cast session target limit reached");
            String id = UUID.randomUUID().toString().replace("-", "");
            targets.put(id, url);
            idsByUrl.put(key, id);
            return id;
        }

        synchronized URL lookup(String id) {
            return targets.get(id);
        }

        boolean isActive() {
            long now = System.currentTimeMillis();
            return now <= expiresAt && now - lastAccessAt <= SESSION_IDLE_TIMEOUT_MS;
        }

        void touch() {
            lastAccessAt = System.currentTimeMillis();
        }
    }

    private static final class ProxyTarget {
        final ProxySession session;
        final URL url;

        ProxyTarget(ProxySession session, URL url) {
            this.session = session;
            this.url = url;
        }
    }

    private static final class Upstream {
        final HttpURLConnection connection;
        final URL finalUrl;
        final int status;

        Upstream(HttpURLConnection connection, URL finalUrl, int status) {
            this.connection = connection;
            this.finalUrl = finalUrl;
            this.status = status;
        }

        void close() {
            connection.disconnect();
        }
    }
}
