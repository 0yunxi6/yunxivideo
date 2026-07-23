package com.yunqi.video.app;

import android.content.Context;

import coil.ImageLoader;

/**
 * Java 侧没法引用 com.yunqi.video.app.native.* 包名（{@code native} 是 Java 保留字）。
 * 这里给 Application 提供 Java 友好的入口，内部反射调用原生 Compose 层的 helper。
 */
public final class NativeBootstrap {
    private NativeBootstrap() {}

    public static void installCrashGuard(Context ctx) {
        try {
            Class<?> clazz = Class.forName("com.yunqi.video.app.native.CrashGuard");
            Object instance = clazz.getField("INSTANCE").get(null);
            clazz.getMethod("install", Context.class).invoke(instance, ctx);
        } catch (Throwable ignored) {
            // 反射失败不影响主流程
        }
    }

    /**
     * 视频下载调度中心：从 SP 恢复历史任务列表，把上次没下完的标记为暂停。
     */
    public static void initVideoDownloader(Context ctx) {
        try {
            Class<?> clazz = Class.forName("com.yunqi.video.app.native.download.VideoDownloader");
            Object instance = clazz.getField("INSTANCE").get(null);
            clazz.getMethod("init", Context.class).invoke(instance, ctx);
        } catch (Throwable ignored) {
            // 反射失败不影响主流程
        }
    }

    /**
     * 追更管理器：从 SP 恢复追更列表，并触发一次后台扫描检查更新。
     */
    public static void initFollowManager(Context ctx) {
        try {
            Class<?> clazz = Class.forName("com.yunqi.video.app.native.follow.FollowManager");
            Object instance = clazz.getField("INSTANCE").get(null);
            clazz.getMethod("init", Context.class).invoke(instance, ctx);
            clazz.getMethod("scanForUpdates", Context.class).invoke(instance, ctx);
        } catch (Throwable ignored) {
            // 反射失败不影响主流程
        }
    }

    public static ImageLoader buildImageLoader(Context ctx) {
        try {
            Class<?> clazz = Class.forName("com.yunqi.video.app.native.YunqiImageLoaderKt");
            Object value = clazz.getMethod("buildYunqiImageLoader", Context.class).invoke(null, ctx);
            if (value instanceof ImageLoader) return (ImageLoader) value;
        } catch (Throwable ignored) {
            // 反射失败时降级到默认 ImageLoader
        }
        return new ImageLoader.Builder(ctx).build();
    }
}
