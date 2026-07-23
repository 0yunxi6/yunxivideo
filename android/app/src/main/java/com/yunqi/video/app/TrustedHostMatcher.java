package com.yunqi.video.app;

import android.net.Uri;
import java.util.Arrays;
import java.util.Locale;

/**
 * 任务 19.1 + Property 5：判断 WebView 即将加载的 URL 是否在白名单内。
 *
 * 不变量：解析 URL 得到 host 后，当且仅当 host 在 hosts 中能通过精确匹配
 * 或后缀通配符 {@code *.domain} 匹配时返回 true；解析失败的 URL 一律返回 false。
 *
 * 默认 hosts：appassets.androidplatform.net、生产 API host、v.qq.com、
 * *.bilibili.com、b23.tv、*.qq.com、localhost。运行时通过
 * {@link #defaultHosts()} 获取，方便在 BuildConfig 注入后续覆盖。
 */
public final class TrustedHostMatcher {

  private TrustedHostMatcher() {}

  public static String[] defaultHosts() {
    return new String[] {
        "appassets.androidplatform.net",
        "115.159.212.190",
        "v.qq.com",
        "*.bilibili.com",
        "b23.tv",
        "*.qq.com",
        "localhost"
    };
  }

  public static boolean isAllowed(Uri uri, String[] hosts) {
    if (uri == null || hosts == null) return false;
    String host = uri.getHost();
    if (host == null || host.isEmpty()) return false;
    String h = host.toLowerCase(Locale.ROOT);
    for (String pattern : hosts) {
      if (pattern == null || pattern.isEmpty()) continue;
      String p = pattern.trim().toLowerCase(Locale.ROOT);
      if (p.equals(h)) return true;
      if (p.startsWith("*.")) {
        String suffix = p.substring(2);
        if (h.equals(suffix) || h.endsWith("." + suffix)) return true;
      }
    }
    return false;
  }

  public static boolean isAllowed(String url, String[] hosts) {
    try {
      return isAllowed(Uri.parse(url == null ? "" : url), hosts);
    } catch (Exception ignored) {
      return false;
    }
  }

  public static String[] mergeHosts(String[] base, String... extras) {
    if (extras == null || extras.length == 0) return base;
    String[] result = Arrays.copyOf(base, base.length + extras.length);
    System.arraycopy(extras, 0, result, base.length, extras.length);
    return result;
  }
}
