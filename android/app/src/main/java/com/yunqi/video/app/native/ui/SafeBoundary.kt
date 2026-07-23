package com.yunqi.video.app.native.ui

import androidx.compose.runtime.Composable

/**
 * 已知不能在 Composable 调用外部用 try-catch 包它（会破坏 Compose group 栈，触发
 * IntStack -2 崩溃）。这里只保留壳，相当于直接调用 content；崩溃捕获走
 * Application 层 CrashReporter / CrashGuard 文件落盘。
 */
@Composable
fun SafeBoundary(name: String, content: @Composable () -> Unit) {
    @Suppress("UNUSED_PARAMETER") val unused = name
    content()
}
