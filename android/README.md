# 云栖Video Android 客户版

这是云栖Video 的原生 Android 工程，可用 Android Studio 打开并构建 APK。

## 工程特点

- 原生 Android 工程，不依赖 Capacitor 或第三方壳工具
- 使用 Android WebView 加载 APK 内置前端资源
- 使用 `WebViewAssetLoader`，入口为 `https://appassets.androidplatform.net/assets/www/index.html`
- 前端资源由 Gradle 自动从 `frontend/dist-app` 同步到 APK
- 支持网页和原生通信：`window.YunqiVideoNative.postMessage(...)`
- 支持系统分享文字/视频链接到 App
- 支持 `yunqi-video://open?...` Deep Link
- 支持 Android 返回键优先交给网页处理
- 支持第三方播放器全屏
- 支持 HTTP 后端 `http://115.159.212.190`

## Android Studio 构建

1. 打开 Android Studio
2. 选择 `Open`
3. 打开项目目录：

```text
android
```

4. 等待 Gradle 同步完成
5. 选择 `app` 运行或构建 APK

## 命令行构建 Debug APK

如果已经安装 Android Gradle 环境：

```powershell
cd "C:\Users\1\Desktop\云栖video\android"
gradle assembleDebug
```

如果后续添加了 Gradle Wrapper，也可以使用：

```powershell
.\gradlew.bat assembleDebug
```

APK 输出位置：

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

## 一键客户测试包

在项目根目录执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-apk.ps1
```

生成文件：

```text
release/yunqi-video-customer-debug.apk
```

## Release 签名

在 `android/gradle.properties` 或本机 Gradle 配置中设置：

```properties
YUNQI_RELEASE_STORE_FILE=C:/path/to/yunqi-release.keystore
YUNQI_RELEASE_STORE_PASSWORD=your_store_password
YUNQI_RELEASE_KEY_ALIAS=yunqi
YUNQI_RELEASE_KEY_PASSWORD=your_key_password
```

然后执行：

```powershell
gradle assembleRelease
```

## 后端要求

App 默认请求：

```text
http://115.159.212.190
```

后端 CORS 需要允许：

```text
https://appassets.androidplatform.net
```

当前后端已配置。
