package com.yunqi.video.app.native

import android.app.PictureInPictureParams
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.view.Window
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.core.view.WindowCompat
import com.yunqi.video.app.BuildConfig
import com.yunqi.video.app.native.ui.AppNavigation
import com.yunqi.video.app.native.ui.AppViewModel
import com.yunqi.video.app.native.ui.theme.YunqiTheme

/**
 * 云栖Video 原生 Activity（A 方案）。LAUNCHER。
 */
class NativeMainActivity : ComponentActivity() {

    companion object {
        const val EXTRA_SKIP_BOOTSTRAP_FOR_TESTS = "com.yunqi.video.app.extra.SKIP_BOOTSTRAP_FOR_TESTS"
    }

    /** 由 WebPlayerScreen 在挂载/卸载时切换。仅当 true 时 onUserLeaveHint 才进 PiP。 */
    var pipAllowed: Boolean = false

    private val viewModel: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        actionBar?.hide()
        // CrashGuard 已在 Application.onCreate 装好；这里不再重复
        WindowCompat.setDecorFitsSystemWindows(window, true)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val display = windowManager.defaultDisplay
            val best = display.supportedModes
                .filter { it.refreshRate <= 165f }
                .maxByOrNull { it.refreshRate }
            if (best != null) {
                val params: WindowManager.LayoutParams = window.attributes
                params.preferredDisplayModeId = best.modeId
                params.preferredRefreshRate = best.refreshRate
                window.attributes = params
            }
        }

        val skipTestBootstrap =
            BuildConfig.DEBUG && intent.getBooleanExtra(EXTRA_SKIP_BOOTSTRAP_FOR_TESTS, false)
        if (!skipTestBootstrap) viewModel.bootstrap()
        // 处理"通过微信/浏览器分享进来"的 Intent
        com.yunqi.video.app.native.ShareIntents.parse(intent)?.let { viewModel.pushShare(it) }

        val crashText = com.yunqi.video.app.native.CrashGuard.consume(this)
        setContent {
            YunqiTheme {
                AppNavigation(viewModel = viewModel)
                if (crashText != null) {
                    com.yunqi.video.app.native.ui.CrashReportDialog(text = crashText)
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        com.yunqi.video.app.native.ShareIntents.parse(intent)?.let { viewModel.pushShare(it) }
    }

    override fun onResume() {
        super.onResume()
        // 用户可能刚去系统设置开了「允许安装未知应用」回来，把标志位清一下，
        // 让更新弹窗下次能正常进入下载流程
        com.yunqi.video.app.native.AppUpdater.clearPermissionFlag()
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // 只有播放页主动允许时才进画中画
        if (!pipAllowed) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            runCatching {
                enterPictureInPictureMode(
                    PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9)).build()
                )
            }
        }
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
    }
}
