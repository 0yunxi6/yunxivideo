package com.yunqi.video.app.native

import android.content.Context
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.disk.DiskCache
import coil.memory.MemoryCache
import coil.request.CachePolicy
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/**
 * Coil 全局 ImageLoader 配置：
 *  - 内存缓存 25%（大图也能稳）
 *  - 磁盘缓存 50MB
 *  - OkHttpClient 显式 connect/read 超时（默认 10s 太长）
 *  - 关闭 crossfade 微动画的位图保留以减少 GC 压力
 *
 * 在 Application.onCreate 里通过实现 [ImageLoaderFactory] 自动接管 Coil 全局实例。
 */
fun buildYunqiImageLoader(context: Context): ImageLoader = ImageLoader.Builder(context)
    .memoryCache {
        MemoryCache.Builder(context)
            .maxSizePercent(0.25)
            .build()
    }
    .diskCache {
        DiskCache.Builder()
            .directory(context.cacheDir.resolve("image_cache"))
            .maxSizeBytes(50L * 1024 * 1024)
            .build()
    }
    .memoryCachePolicy(CachePolicy.ENABLED)
    .diskCachePolicy(CachePolicy.ENABLED)
    .networkCachePolicy(CachePolicy.ENABLED)
    .respectCacheHeaders(false)
    .okHttpClient {
        OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(8, TimeUnit.SECONDS)
            .writeTimeout(8, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }
    .crossfade(false)
    .build()
