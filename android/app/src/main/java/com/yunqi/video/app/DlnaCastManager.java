package com.yunqi.video.app;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.text.TextUtils;

import org.json.JSONArray;
import org.json.JSONObject;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import java.io.ByteArrayInputStream;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import javax.xml.parsers.DocumentBuilderFactory;

public class DlnaCastManager {
    private static final String MULTICAST_ADDRESS = "239.255.255.250";
    private static final int MULTICAST_PORT = 1900;
    /** SSDP 搜索总时长。延长到 10s 让慢响应的电视也能被收到。 */
    private static final int DISCOVERY_TIMEOUT_MS = 10_000;
    private static final int SOCKET_TIMEOUT_MS = 800;
    /** 任务 20.1 / R6.4：单次 SOAP 请求 / 渲染器响应总超时不超过 10 秒。 */
    private static final int HTTP_TIMEOUT_MS = 10_000;
    private static final int CAST_DEADLINE_MS = 10_000;
    private static final String MEDIA_RENDERER = "urn:schemas-upnp-org:device:MediaRenderer:1";
    private static final String AV_TRANSPORT = "urn:schemas-upnp-org:service:AVTransport:1";
    private static final String RENDERING_CONTROL = "urn:schemas-upnp-org:service:RenderingControl:1";

    private final Context context;
    private final Map<String, CastDevice> devices = new ConcurrentHashMap<>();

    public DlnaCastManager(Context context) {
        this.context = context.getApplicationContext();
    }

    public String getDeviceHost(String deviceId) {
        CastDevice device = devices.get(deviceId == null ? "" : deviceId.trim());
        return device == null ? "" : device.host();
    }

    public String scanDevices() {
        JSONArray array = new JSONArray();
        LinkedHashMap<String, CastDevice> found = new LinkedHashMap<>();
        WifiManager.MulticastLock lock = null;
        DatagramSocket socket = null;
        try {
            WifiManager wifiManager = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifiManager != null) {
                lock = wifiManager.createMulticastLock("yunqi-dlna-scan");
                lock.setReferenceCounted(false);
                lock.acquire();
            }

            socket = new DatagramSocket();
            socket.setReuseAddress(true);
            socket.setSoTimeout(SOCKET_TIMEOUT_MS);
            InetAddress address = InetAddress.getByName(MULTICAST_ADDRESS);
            // 多 ST 多轮 M-SEARCH：尽量拿到所有渲染器（小米电视 / 海信 / TCL / Apple TV / 米家盒子）
            String[] targets = new String[] {
                MEDIA_RENDERER,
                AV_TRANSPORT,
                RENDERING_CONTROL,
                "upnp:rootdevice",
                "ssdp:all",
                "urn:schemas-upnp-org:device:ZonePlayer:1",
                "urn:dial-multiscreen-org:service:dial:1"
            };
            // 三轮搜索：每轮间隔不同，覆盖网络抖动
            for (String target : targets) sendSearch(socket, address, target);
            Thread.sleep(180);
            for (String target : targets) sendSearch(socket, address, target);
            Thread.sleep(420);
            sendSearch(socket, address, MEDIA_RENDERER);
            sendSearch(socket, address, AV_TRANSPORT);
            Thread.sleep(620);
            sendSearch(socket, address, MEDIA_RENDERER);

            long deadline = System.currentTimeMillis() + DISCOVERY_TIMEOUT_MS;
            byte[] buffer = new byte[8192];
            while (System.currentTimeMillis() < deadline) {
                try {
                    DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                    socket.receive(packet);
                    String response = new String(packet.getData(), packet.getOffset(), packet.getLength(), StandardCharsets.UTF_8);
                    Map<String, String> headers = parseHeaders(response);
                    String location = headers.get("location");
                    if (TextUtils.isEmpty(location)) continue;
                    CastDevice device = fetchDevice(location.trim());
                    if (device == null || TextUtils.isEmpty(device.controlUrl)) continue;
                    found.put(device.id, device);
                } catch (Exception ignored) {
                }
            }

            if (!found.isEmpty()) {
                devices.clear();
                devices.putAll(found);
            }
            LinkedHashMap<String, CastDevice> output = found.isEmpty() ? new LinkedHashMap<>(devices) : found;
            for (CastDevice device : output.values()) array.put(device.toJson());
            return response(true, "已找到 " + array.length() + " 台投屏设备。", array);
        } catch (Exception error) {
            return response(false, "搜索投屏设备失败，请确认手机和电视在同一 Wi-Fi。", array);
        } finally {
            if (socket != null) socket.close();
            if (lock != null && lock.isHeld()) lock.release();
        }
    }

    public String castToDevice(String payload) {
        try {
            JSONObject data = new JSONObject(payload == null ? "{}" : payload);
            String deviceId = data.optString("deviceId", "").trim();
            String directUrl = firstNonEmpty(data.optString("mediaUrl"), data.optString("directMediaUrl"));
            String proxyUrl = data.optString("proxyUrl", "").trim();
            String mimeType = firstNonEmpty(data.optString("mimeType"), guessMimeType(directUrl), "video/mp4");
            String title = firstNonEmpty(data.optString("title"), "云栖Video");
            String episode = data.optString("episode", "").trim();
            if (!TextUtils.isEmpty(episode) && !title.contains(episode)) title = title + " " + episode;
            if (TextUtils.isEmpty(deviceId)) return simpleResponse(false, "请选择投屏设备。", "dlna");
            if (TextUtils.isEmpty(directUrl)) return simpleResponse(false, "还没有捕获到默认 A 解析后的播放流，请先在手机上播放几秒后再投屏。", "dlna");
            CastDevice device = devices.get(deviceId);
            if (device == null) return simpleResponse(false, "设备已离线，请重新搜索。", "dlna");
            if (!isCastableParserOutput(directUrl)) throw new IllegalArgumentException("A parsed media URL is required");
            if (!TextUtils.isEmpty(proxyUrl) && !isLocalProxyUrl(proxyUrl)) proxyUrl = "";
            boolean headersRequired = data.optBoolean("requiresProxyVerification", false)
                    || !TextUtils.isEmpty(data.optString("referer"))
                    || !TextUtils.isEmpty(data.optString("cookie"))
                    || !TextUtils.isEmpty(data.optString("userAgent"));
            if (!headersRequired) {
                try {
                    PlaybackVerification direct = push(device, directUrl, title, mimeType, false);
                    if (direct == PlaybackVerification.CONFIRMED || direct == PlaybackVerification.UNVERIFIED) {
                        return castResponse(device, "direct");
                    }
                } catch (Exception directError) {
                    if (TextUtils.isEmpty(proxyUrl)) throw directError;
                }
            }
            if (TextUtils.isEmpty(proxyUrl)) throw new IllegalStateException("Renderer did not confirm direct playback");
            probeProxy(proxyUrl, mimeType);
            PlaybackVerification proxied = push(device, proxyUrl, title, mimeType, true);
            if (proxied == PlaybackVerification.FAILED) throw new IllegalStateException("Renderer rejected the cast proxy stream");
            return castResponse(device, "proxy");
        } catch (Exception error) {
            return simpleResponse(false, "投屏失败，请先确认手机端视频能播放，再重新投屏。", "dlna");
        }
    }

    public String controlDevice(String payload) {
        try {
            JSONObject data = new JSONObject(payload == null ? "{}" : payload);
            CastDevice device = devices.get(data.optString("deviceId", ""));
            if (device == null) return simpleResponse(false, "设备已离线，请重新搜索。", "dlna");
            String action = data.optString("action", "").trim().toLowerCase(Locale.ROOT);
            if ("pause".equals(action)) {
                pause(device);
                return simpleResponse(true, "电视已暂停。", "dlna", device);
            }
            if ("play".equals(action) || "resume".equals(action)) {
                play(device);
                return simpleResponse(true, "电视已继续播放。", "dlna", device);
            }
            if ("stop".equals(action)) return stopDevice(payload);
            return simpleResponse(false, "这个控制暂时不支持。", "dlna", device);
        } catch (Exception error) {
            return simpleResponse(false, "电视暂时没有响应，可以用遥控器操作或重新投屏。", "dlna");
        }
    }

    public String stopDevice(String payload) {
        try {
            JSONObject data = new JSONObject(payload == null ? "{}" : payload);
            CastDevice device = devices.get(data.optString("deviceId", ""));
            if (device == null) return simpleResponse(false, "设备已离线，请重新搜索。", "dlna");
            soap(device, "Stop", "<InstanceID>0</InstanceID>");
            return simpleResponse(true, "已停止投屏。", "dlna", device);
        } catch (Exception error) {
            return simpleResponse(false, "停止投屏失败。", "dlna");
        }
    }

    private void sendSearch(DatagramSocket socket, InetAddress address, String target) throws Exception {
        // 用主流投屏 app 的 UA，减少电视端 UA 黑名单误判
        String message = "M-SEARCH * HTTP/1.1\r\n"
                + "HOST: " + MULTICAST_ADDRESS + ":" + MULTICAST_PORT + "\r\n"
                + "MAN: \"ssdp:discover\"\r\n"
                + "MX: 3\r\n"
                + "ST: " + target + "\r\n"
                + "USER-AGENT: Linux/4.0 UPnP/1.1 BubbleUPnP/4.0 YunqiVideo/1.0\r\n\r\n";
        byte[] bytes = message.getBytes(StandardCharsets.UTF_8);
        socket.send(new DatagramPacket(bytes, bytes.length, address, MULTICAST_PORT));
    }

    private Map<String, String> parseHeaders(String response) {
        Map<String, String> headers = new LinkedHashMap<>();
        String[] lines = response.split("\\r?\\n");
        for (String line : lines) {
            int index = line.indexOf(':');
            if (index <= 0) continue;
            headers.put(line.substring(0, index).trim().toLowerCase(Locale.ROOT), line.substring(index + 1).trim());
        }
        return headers;
    }

    private CastDevice fetchDevice(String location) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(location).openConnection();
            connection.setConnectTimeout(HTTP_TIMEOUT_MS);
            connection.setReadTimeout(HTTP_TIMEOUT_MS);
            connection.setUseCaches(false);
            String xml = readText(connection.getInputStream());
            return parseDevice(location, xml);
        } catch (Exception ignored) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private CastDevice parseDevice(String location, String xml) throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        try { factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true); } catch (Exception ignored) {}
        Document document = factory.newDocumentBuilder().parse(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)));
        String urlBase = firstNonEmpty(text(document, "URLBase"), location);
        String name = firstNonEmpty(text(document, "friendlyName"), text(document, "modelName"), "DLNA 设备");
        String manufacturer = text(document, "manufacturer");
        String modelName = text(document, "modelName");
        NodeList services = document.getElementsByTagName("service");
        for (int i = 0; i < services.getLength(); i++) {
            Node node = services.item(i);
            if (!(node instanceof Element)) continue;
            Element service = (Element) node;
            String serviceType = childText(service, "serviceType");
            if (!serviceType.startsWith(AV_TRANSPORT.substring(0, AV_TRANSPORT.length() - 1))) continue;
            String controlUrl = resolveUrl(urlBase, childText(service, "controlURL"));
            String id = stableId(location + controlUrl + name);
            return new CastDevice(id, name, manufacturer, modelName, location, controlUrl, serviceType);
        }
        return null;
    }

    private String resolveUrl(String base, String value) throws Exception {
        if (TextUtils.isEmpty(value)) return "";
        return new URL(new URL(base), value).toString();
    }

    private PlaybackVerification push(CastDevice device, String mediaUrl, String title, String mimeType, boolean requireConfirmation) throws Exception {
        try {
            soap(device, "Stop", "<InstanceID>0</InstanceID>");
        } catch (Exception ignored) {
        }
        try {
            soap(device, "SetPlayMode", "<InstanceID>0</InstanceID><NewPlayMode>NORMAL</NewPlayMode>");
        } catch (Exception ignored) {
        }
        // 三次尝试 + 指数退避：electrolux/海信/小米电视常见首次 SOAP 没响应，二次重试基本能通
        Exception lastError = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            try {
                setAvTransportUri(device, mediaUrl, title, mimeType, attempt == 0);
                Thread.sleep(220);
                play(device);
                return verifyPlayback(device, requireConfirmation);
            } catch (Exception error) {
                lastError = error;
                // 间隔 0.5s -> 1.2s
                try { Thread.sleep(500L * (attempt + 1)); } catch (InterruptedException ignored) {}
            }
        }
        if (lastError != null) throw lastError;
        return PlaybackVerification.UNVERIFIED;
    }

    private PlaybackVerification verifyPlayback(CastDevice device, boolean requireConfirmation) {
        long deadline = System.currentTimeMillis() + (requireConfirmation ? 4_000L : 1_800L);
        boolean queried = false;
        boolean stopped = false;
        while (System.currentTimeMillis() < deadline) {
            try {
                Thread.sleep(450L);
                String response = soap(device, "GetTransportInfo", "<InstanceID>0</InstanceID>");
                String state = extractXmlValue(response, "CurrentTransportState").toUpperCase(Locale.ROOT);
                if (state.isEmpty()) return PlaybackVerification.UNVERIFIED;
                queried = true;
                if ("PLAYING".equals(state) || "PAUSED_PLAYBACK".equals(state) || "RECORDING".equals(state)) {
                    return PlaybackVerification.CONFIRMED;
                }
                stopped = "STOPPED".equals(state) || "NO_MEDIA_PRESENT".equals(state);
            } catch (Exception unsupported) {
                return PlaybackVerification.UNVERIFIED;
            }
        }
        return queried && stopped ? PlaybackVerification.FAILED : PlaybackVerification.UNVERIFIED;
    }

    private String extractXmlValue(String xml, String tag) {
        if (xml == null || tag == null) return "";
        int name = xml.indexOf(tag);
        if (name < 0) return "";
        int valueStart = xml.indexOf('>', name + tag.length());
        if (valueStart < 0) return "";
        int valueEnd = xml.indexOf('<', valueStart + 1);
        if (valueEnd < 0) return "";
        return xml.substring(valueStart + 1, valueEnd).trim();
    }

    private void probeProxy(String proxyUrl, String mimeType) throws Exception {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(proxyUrl).openConnection();
            connection.setConnectTimeout(HTTP_TIMEOUT_MS);
            connection.setReadTimeout(HTTP_TIMEOUT_MS);
            connection.setRequestMethod("GET");
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "*/*");
            connection.setRequestProperty("Connection", "close");
            boolean hls = mimeType != null && mimeType.toLowerCase(Locale.ROOT).contains("mpegurl");
            if (!hls) connection.setRequestProperty("Range", "bytes=0-0");
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) throw new IllegalStateException("Cast proxy probe failed: " + status);
            String responseType = connection.getContentType() == null ? "" : connection.getContentType().toLowerCase(Locale.ROOT);
            if (hls || responseType.contains("mpegurl")) {
                String playlist = readText(connection.getInputStream());
                if (!playlist.startsWith("#EXTM3U") && !playlist.startsWith("\uFEFF#EXTM3U")) {
                    throw new IllegalStateException("Cast proxy returned an invalid HLS playlist");
                }
            }
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void setAvTransportUri(CastDevice device, String mediaUrl, String title, String mimeType, boolean withMetadata) throws Exception {
        String protocolInfo = "http-get:*:" + firstNonEmpty(mimeType, guessMimeType(mediaUrl), "video/mp4") + ":*";
        String metadata = "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\">"
                + "<item id=\"0\" parentID=\"0\" restricted=\"1\">"
                + "<dc:title>" + escape(title) + "</dc:title>"
                + "<upnp:class>object.item.videoItem</upnp:class>"
                + "<res protocolInfo=\"" + escape(protocolInfo) + "\">" + escape(mediaUrl) + "</res>"
                + "</item></DIDL-Lite>";
        soap(device, "SetAVTransportURI", "<InstanceID>0</InstanceID><CurrentURI>" + escape(mediaUrl) + "</CurrentURI><CurrentURIMetaData>" + (withMetadata ? escape(metadata) : "") + "</CurrentURIMetaData>");
    }

    private void play(CastDevice device) throws Exception {
        try {
            soap(device, "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>");
        } catch (Exception firstError) {
            Thread.sleep(320);
            soap(device, "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>");
        }
    }

    private void pause(CastDevice device) throws Exception {
        try {
            soap(device, "Pause", "<InstanceID>0</InstanceID>");
        } catch (Exception firstError) {
            Thread.sleep(220);
            soap(device, "Pause", "<InstanceID>0</InstanceID>");
        }
    }

    private String soap(CastDevice device, String action, String body) throws Exception {
        String envelope = "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
                + "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">"
                + "<s:Body><u:" + action + " xmlns:u=\"" + device.serviceType + "\">" + body + "</u:" + action + "></s:Body></s:Envelope>";
        byte[] bytes = envelope.getBytes(StandardCharsets.UTF_8);
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(device.controlUrl).openConnection();
            connection.setConnectTimeout(HTTP_TIMEOUT_MS);
            connection.setReadTimeout(HTTP_TIMEOUT_MS);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"");
            connection.setRequestProperty("SOAPACTION", "\"" + device.serviceType + "#" + action + "\"");
            connection.setRequestProperty("User-Agent", "YunqiVideo/1.0 Android DLNA");
            connection.setRequestProperty("Accept", "*/*");
            connection.setRequestProperty("Connection", "close");
            connection.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream outputStream = connection.getOutputStream()) {
                outputStream.write(bytes);
            }
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) throw new IllegalStateException("DLNA action failed: " + status);
            InputStream responseBody = connection.getInputStream();
            return responseBody == null ? "" : readText(responseBody);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private String readText(InputStream inputStream) throws Exception {
        StringBuilder builder = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(inputStream, StandardCharsets.UTF_8))) {
            char[] buffer = new char[2048];
            int count;
            while ((count = reader.read(buffer)) != -1) builder.append(buffer, 0, count);
        }
        return builder.toString();
    }

    private String text(Document document, String tag) {
        NodeList nodes = document.getElementsByTagName(tag);
        if (nodes.getLength() == 0 || nodes.item(0) == null) return "";
        return nodes.item(0).getTextContent() == null ? "" : nodes.item(0).getTextContent().trim();
    }

    private String childText(Element element, String tag) {
        NodeList nodes = element.getElementsByTagName(tag);
        if (nodes.getLength() == 0 || nodes.item(0) == null) return "";
        return nodes.item(0).getTextContent() == null ? "" : nodes.item(0).getTextContent().trim();
    }

    private String stableId(String value) {
        return UUID.nameUUIDFromBytes(value.getBytes(StandardCharsets.UTF_8)).toString();
    }

    private String firstNonEmpty(String... values) {
        for (String value : values) {
            if (value != null && !value.trim().isEmpty()) return value.trim();
        }
        return "";
    }

    public static boolean isCastableParserOutput(String value) {
        if (value == null || value.trim().isEmpty()) return false;
        try {
            URL url = new URL(value.trim());
            String scheme = url.getProtocol() == null ? "" : url.getProtocol().toLowerCase(Locale.ROOT);
            if (!"http".equals(scheme) && !"https".equals(scheme)) return false;
            if (url.getHost() == null || url.getHost().trim().isEmpty() || isOfficialWatchPage(url)) return false;
            String lower = value.toLowerCase(Locale.ROOT);
            String path = url.getPath() == null ? "" : url.getPath().toLowerCase(Locale.ROOT);
            return path.endsWith(".m3u8")
                    || path.endsWith(".m3u")
                    || path.endsWith(".mp4")
                    || path.endsWith(".m4v")
                    || path.endsWith(".flv")
                    || path.endsWith(".webm")
                    || path.endsWith(".mkv")
                    || lower.contains(".m3u8")
                    || lower.contains("type=m3u8")
                    || lower.contains("mime=video")
                    || path.endsWith("/api/resolve/hls")
                    || path.endsWith("/api/resolve/media");
        } catch (Exception ignored) {
            return false;
        }
    }

    private static boolean isOfficialWatchPage(URL url) {
        String host = url.getHost() == null ? "" : url.getHost().toLowerCase(Locale.ROOT);
        String path = url.getPath() == null ? "" : url.getPath().toLowerCase(Locale.ROOT);
        if (("v.qq.com".equals(host) || "m.v.qq.com".equals(host)) && path.startsWith("/x/")) return true;
        if (("www.youku.com".equals(host) || "v.youku.com".equals(host) || "m.youku.com".equals(host)) && path.contains("/v_")) return true;
        if (("www.iqiyi.com".equals(host) || "m.iqiyi.com".equals(host)) && (path.contains("/v_") || path.contains("/a_"))) return true;
        if (("www.mgtv.com".equals(host) || "m.mgtv.com".equals(host)) && (path.startsWith("/b/") || path.startsWith("/l/"))) return true;
        return ("www.bilibili.com".equals(host) || "m.bilibili.com".equals(host))
                && (path.startsWith("/video/") || path.startsWith("/bangumi/"));
    }

    private boolean isLocalProxyUrl(String value) {
        try {
            URL url = new URL(value);
            if (!"http".equalsIgnoreCase(url.getProtocol()) || url.getPort() <= 0) return false;
            String host = url.getHost() == null ? "" : url.getHost();
            if (!host.matches("\\d{1,3}(?:\\.\\d{1,3}){3}")) return false;
            String[] octets = host.split("\\.");
            for (String octet : octets) {
                int number = Integer.parseInt(octet);
                if (number < 0 || number > 255) return false;
            }
            int first = Integer.parseInt(octets[0]);
            int second = Integer.parseInt(octets[1]);
            boolean local = first == 10
                    || (first == 172 && second >= 16 && second <= 31)
                    || (first == 192 && second == 168)
                    || (first == 100 && second >= 64 && second <= 127);
            if (!local) return false;
            String path = url.getPath() == null ? "" : url.getPath();
            return path.matches("/media/[a-f0-9]{32}/[a-f0-9]{32}");
        } catch (Exception ignored) {
            return false;
        }
    }

    private boolean isLikelyMediaUrl(String value) {
        return isCastableParserOutput(value);
    }

    private String guessMimeType(String value) {
        String lower = value == null ? "" : value.toLowerCase(Locale.ROOT);
        if (lower.contains(".m3u8") || lower.contains("type=m3u8")) return "application/vnd.apple.mpegurl";
        if (lower.contains(".mp4") || lower.contains(".m4s")) return "video/mp4";
        if (lower.contains(".m4v")) return "video/x-m4v";
        if (lower.contains(".ts")) return "video/mp2t";
        if (lower.contains(".flv")) return "video/x-flv";
        if (lower.contains(".webm")) return "video/webm";
        if (lower.contains(".mkv")) return "video/x-matroska";
        return "";
    }

    private String escape(String value) {
        if (value == null) return "";
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&apos;");
    }

    private String response(boolean ok, String message, JSONArray devices) {
        try {
            JSONObject response = new JSONObject();
            response.put("ok", ok);
            response.put("mode", "dlna");
            response.put("message", message);
            response.put("devices", devices);
            return response.toString();
        } catch (Exception ignored) {
            return "{\"ok\":false,\"mode\":\"dlna\",\"devices\":[]}";
        }
    }

    private String castResponse(CastDevice device, String transport) {
        try {
            JSONObject response = new JSONObject();
            response.put("ok", true);
            response.put("mode", "dlna");
            response.put("message", "Cast started");
            response.put("transport", transport);
            response.put("device", device.toJson());
            return response.toString();
        } catch (Exception ignored) {
            return "{\"ok\":true,\"mode\":\"dlna\"}";
        }
    }

    private String simpleResponse(boolean ok, String message, String mode) {
        return simpleResponse(ok, message, mode, null);
    }

    private String simpleResponse(boolean ok, String message, String mode, CastDevice device) {
        try {
            JSONObject response = new JSONObject();
            response.put("ok", ok);
            response.put("mode", mode);
            response.put("message", message);
            if (device != null) response.put("device", device.toJson());
            return response.toString();
        } catch (Exception ignored) {
            return ok ? "{\"ok\":true}" : "{\"ok\":false}";
        }
    }

    private enum PlaybackVerification {
        CONFIRMED,
        UNVERIFIED,
        FAILED
    }

    private static class CastDevice {
        final String id;
        final String name;
        final String manufacturer;
        final String modelName;
        final String location;
        final String controlUrl;
        final String serviceType;

        CastDevice(String id, String name, String manufacturer, String modelName, String location, String controlUrl, String serviceType) {
            this.id = id;
            this.name = name;
            this.manufacturer = manufacturer;
            this.modelName = modelName;
            this.location = location;
            this.controlUrl = controlUrl;
            this.serviceType = serviceType;
        }

        JSONObject toJson() throws Exception {
            JSONObject json = new JSONObject();
            json.put("id", id);
            json.put("name", name);
            json.put("manufacturer", manufacturer == null ? "" : manufacturer);
            json.put("modelName", modelName == null ? "" : modelName);
            json.put("location", location);
            json.put("host", host(location));
            json.put("type", "DLNA");
            return json;
        }

        String host() {
            return host(location);
        }

        private String host(String value) {
            try {
                URI uri = new URI(value == null ? "" : value);
                return uri.getHost() == null ? "" : uri.getHost();
            } catch (Exception ignored) {
                return "";
            }
        }
    }
}
