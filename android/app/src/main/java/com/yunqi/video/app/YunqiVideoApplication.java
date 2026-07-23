package com.yunqi.video.app;

import android.app.Application;
import android.webkit.WebView;

import coil.ImageLoader;
import coil.ImageLoaderFactory;

public class YunqiVideoApplication extends Application implements ImageLoaderFactory {
    @Override
    public void onCreate() {
        super.onCreate();
        // 顺序：CrashGuard 先装（写 SharedPreferences，下次启动给原生 UI 弹），
        // CrashReporter 后装（写 crash 文件给 WebView 壳上报）。
        // 后装的会先收到异常，处理完调用 previous → CrashGuard，链式触发。
        NativeBootstrap.installCrashGuard(this);
        CrashReporter.install(this);
        // 恢复下载任务列表
        NativeBootstrap.initVideoDownloader(this);
        // 恢复追更列表 + 后台扫描更新
        NativeBootstrap.initFollowManager(this);
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
    }

    @Override
    public ImageLoader newImageLoader() {
        return NativeBootstrap.buildImageLoader(this);
    }
}
