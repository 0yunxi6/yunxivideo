package com.yunqi.video.app.native.ui.theme

import android.app.Activity
import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import com.yunqi.video.app.native.data.Prefs

private val Brand = Color(0xFFF0533F)
private val Accent = Color(0xFF0EA5A4)
private val Danger = Color(0xFFDC2626)

private val LightColors = lightColorScheme(
    primary = Brand,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFFCE6E1),
    onPrimaryContainer = Color(0xFF651A0E),
    secondary = Accent,
    onSecondary = Color.White,
    background = Color(0xFFFAFAFA),
    onBackground = Color(0xFF18181B),
    surface = Color.White,
    onSurface = Color(0xFF18181B),
    surfaceVariant = Color(0xFFF4F4F5),
    onSurfaceVariant = Color(0xFF52525B),
    outline = Color(0xFFE4E4E7),
    outlineVariant = Color(0xFFEFEFF1),
    error = Danger,
    onError = Color.White
)

private val DarkColors = darkColorScheme(
    primary = Brand,
    onPrimary = Color.White,
    primaryContainer = Color(0xFF3A1610),
    onPrimaryContainer = Color(0xFFFCD8D1),
    secondary = Accent,
    onSecondary = Color.White,
    background = Color(0xFF0B0B0E),
    onBackground = Color(0xFFE4E4E7),
    surface = Color(0xFF15151A),
    onSurface = Color(0xFFE4E4E7),
    surfaceVariant = Color(0xFF1F1F25),
    onSurfaceVariant = Color(0xFF9CA3AF),
    outline = Color(0xFF2A2A33),
    outlineVariant = Color(0xFF1A1A20),
    error = Danger,
    onError = Color.White
)

private val YunqiTypography = Typography(
    displayLarge = TextStyle(fontSize = 32.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.sp),
    headlineMedium = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.sp),
    titleLarge = TextStyle(fontSize = 18.sp, fontWeight = FontWeight.SemiBold),
    titleMedium = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Medium),
    bodyLarge = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Normal),
    bodyMedium = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Normal),
    bodySmall = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Normal),
    labelMedium = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Medium)
)

@Composable
fun YunqiTheme(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val prefs = remember { Prefs.get(context) }
    // 让设置页改主题/动态色/字体后 立刻重组
    var bump by remember { mutableStateOf(0) }
    androidx.compose.runtime.DisposableEffect(prefs) {
        val sp = context.applicationContext.getSharedPreferences("yunqi_native_prefs", android.content.Context.MODE_PRIVATE)
        val listener = android.content.SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            if (key == "theme_mode" || key == "dynamic_color" || key == "font_scale") bump++
        }
        sp.registerOnSharedPreferenceChangeListener(listener)
        onDispose { sp.unregisterOnSharedPreferenceChangeListener(listener) }
    }
    @Suppress("UNUSED_EXPRESSION") bump
    val systemDark = isSystemInDarkTheme()
    val mode = prefs.themeMode
    val darkTheme = when (mode) {
        "light" -> false
        "dark" -> true
        else -> systemDark
    }
    val dynamicColor = prefs.dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    val colorScheme = when {
        dynamicColor -> if (darkTheme) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        darkTheme -> DarkColors
        else -> LightColors
    }
    val fontScaleMul = when (prefs.fontScale) {
        "small" -> 0.9f
        "large" -> 1.18f
        else -> 1.0f
    }

    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as Activity).window
            @Suppress("DEPRECATION") window.statusBarColor = colorScheme.background.toArgb()
            @Suppress("DEPRECATION") window.navigationBarColor = colorScheme.background.toArgb()
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !darkTheme
                isAppearanceLightNavigationBars = !darkTheme
            }
        }
    }
    val baseDensity = androidx.compose.ui.platform.LocalDensity.current
    val scaledDensity = androidx.compose.ui.unit.Density(
        density = baseDensity.density,
        fontScale = baseDensity.fontScale * fontScaleMul
    )
    androidx.compose.runtime.CompositionLocalProvider(
        androidx.compose.ui.platform.LocalDensity provides scaledDensity
    ) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = YunqiTypography,
            content = content
        )
    }
}
