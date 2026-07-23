package com.yunqi.video.app

import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.yunqi.video.app.native.NativeMainActivity
import com.yunqi.video.app.native.ui.profile.PortraitCaptureActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class SmokeTest {

    private fun launchNativeShell(): ActivityScenario<NativeMainActivity> {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val intent = Intent(context, NativeMainActivity::class.java).apply {
            putExtra(NativeMainActivity.EXTRA_SKIP_BOOTSTRAP_FOR_TESTS, true)
        }
        return ActivityScenario.launch(intent)
    }

    @Test
    fun launcherActivityCreatesTheNativeComposeShell() {
        launchNativeShell().use { scenario ->
            scenario.onActivity { activity -> assertNotNull(activity) }
        }
    }

    @Test
    fun nativeShellSurvivesActivityRecreation() {
        launchNativeShell().use { scenario ->
            scenario.recreate()
            scenario.onActivity { activity -> assertNotNull(activity) }
        }
    }

    @Test
    fun qrScannerIsLockedToPortrait() {
        ActivityScenario.launch(PortraitCaptureActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                assertEquals(
                    ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
                    activity.requestedOrientation,
                )
            }
        }
    }
}
