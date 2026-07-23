package com.yunqi.video.app.native.util

/**
 * 把后端 video-meta 返回的脏标题清洗成纯片名。
 *
 * 实例：
 *   "庆余年第二季_电视剧_高清完整版视频" -> "庆余年第二季"
 *   "狐妖小红娘12 镜花缘篇 - 第1集"     -> "狐妖小红娘12 镜花缘篇"
 *   "在线观看 仙逆 全集"                 -> "仙逆"
 */
object TitleSanitizer {

    private val TRAILING_SUFFIXES = listOf(
        "_高清完整版视频", "_高清完整版", "_高清版", "_完整版",
        "_电视剧", "_电影", "_综艺", "_动漫", "_动画",
        "_在线观看", "_在线播放", "_在线", "_全集", "_全网首播",
        " 高清完整版", " 完整版", " 在线观看",
        "_视频", "_片源", "_蓝光"
    )

    private val LEADING_PREFIXES = listOf(
        "在线观看 ", "免费观看 ", "高清 ", "蓝光 "
    )

    fun clean(rawTitle: String?): String {
        var s = (rawTitle ?: "").trim()
        if (s.isEmpty()) return ""

        // 1. 去掉所有"_xxx" 尾巴（贪心循环，处理多重后缀）
        var changed = true
        while (changed) {
            changed = false
            for (suffix in TRAILING_SUFFIXES) {
                if (s.endsWith(suffix, ignoreCase = true)) {
                    s = s.removeSuffix(suffix).trimEnd('_', '-', ' ')
                    changed = true
                }
            }
        }

        // 2. 去掉前缀
        for (prefix in LEADING_PREFIXES) {
            if (s.startsWith(prefix, ignoreCase = true)) {
                s = s.removePrefix(prefix).trim()
            }
        }

        // 3. 去掉末尾「 - 第N集 / · 第N集 / _第N集 / _140」之类
        //    包括下划线分隔的脏数据（早期某次写入的"仙逆_140"这种格式）
        s = s.replace(Regex("[\\s·\\-_]+第\\s*\\d+\\s*集.*$"), "").trim()
        s = s.replace(Regex("[\\s·\\-_]+\\d+\\s*集$"), "").trim()
        s = s.replace(Regex("_\\d+$"), "").trim()

        // 4. 折叠空白
        s = s.replace(Regex("\\s+"), " ")

        return s.ifBlank { rawTitle?.trim().orEmpty() }
    }
}
