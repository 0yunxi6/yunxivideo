/**
 * App 发布信息（集中配置，供网页「下载App」与移动端「检查更新」共用）。
 *
 * 注意：versionName/versionCode 必须与 android/app/build.gradle 保持一致。
 * 升级流程：构建新 APK → 放入 backend/public/downloads/ → 改这里的版本与文件名。
 */
export const APP_RELEASE = {
  versionName: '1.1.9',
  versionCode: 73,
  fileName: 'yunqi-video-v1.1.9-release.apk',
  // 相对下载路径（前端拼上后端 origin，移动端用绝对 URL）
  downloadPath: '/downloads/yunqi-video-v1.1.9-release.apk',
  fileSize: 3739470,
  desktop: {
    versionName: '1.1.1',
    setupFileName: 'yunqi-video-windows-1.1.1-x64-setup.exe',
    setupPath: '/downloads/yunqi-video-windows-1.1.1-x64-setup.exe',
    setupFileSize: 92028999,
    portableFileName: 'yunqi-video-windows-1.1.1-x64-portable.exe',
    portablePath: '/downloads/yunqi-video-windows-1.1.1-x64-portable.exe',
    portableFileSize: 91795228,
  },
  changelog: [
    '详情页点击海报或剧集后改为 16:9 小窗播放，保留播放器正常横屏全屏',
    '修复小窗连续切集后投屏或下载可能误用上一集媒体缓存的问题',
    '解析或原生播放异常时自动重新发起一次默认 A 解析，再进入兼容播放',
    'Android 播放改为默认 A 隐藏解析后由原生播放器接管，并始终选择设备支持的最高画质',
    '修复解析媒体重定向、Range 请求和 Wi-Fi 下长期停在连接中的问题',
    '投屏支持安全的手机局域网代理、多级 HLS 清单、密钥、分片与播放状态确认',
    '恢复独立播放页的视频控件正常全屏，所有播放入口行为一致',
    '恢复视频控件正常全屏，移除跳转到整页网页播放器的错误入口',
    'Android 解析改走服务端代理，避免 Wi-Fi 直连解析站时长期连接',
    'Android 播放保持在适配手机的原生页面，不再自动横屏或隐藏系统栏',
    '投屏改为发送真实 HLS/MP4 播放流，并通过本地代理兼容播放清单、分片和请求头',
    '投屏前自动等待媒体流，支持 Android 13+ 附近设备权限和停止投屏',
    '全新统一网页、Windows 与 Android 视觉体验',
    '支持邮箱账号、自动续期和 Android 扫码登录网页',
    '优化首页推荐、搜索、详情、选集和播放流程',
    '提升封面稳定性、缓存效率与跨端历史收藏同步',
    '新增邮箱验证、失效内容回退和播放慢加载换线路提示',
  ],
  publishedAt: '2026-07-15',
};
