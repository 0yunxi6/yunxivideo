package com.yunqi.video.app.native

import android.content.Context
import android.content.SharedPreferences
import java.io.PrintWriter
import java.io.StringWriter

/**
 * 把 app 崩溃 stack trace 写到 SharedPreferences，下次启动时弹出来给用户。
 * 不阻止崩溃本身（让系统正常处理），只是留个尾巴。
 */
object CrashGuard {
    private const val KEY = "last_crash"
    private const val NAME = "yunqi_crash"

    fun install(context: Context) {
        val sp = context.applicationContext.getSharedPreferences(NAME, Context.MODE_PRIVATE)
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            try {
                val sw = StringWriter()
                throwable.printStackTrace(PrintWriter(sw))
                // 用 commit() 同步刷盘，否则进程被 kill 后丢失
                sp.edit()
                    .putString(KEY, "${throwable::class.java.simpleName}: ${throwable.message}\n\n$sw")
                    .commit()
                android.util.Log.e("YunqiCrash", "捕获到崩溃", throwable)
            } catch (_: Throwable) {
            }
            previous?.uncaughtException(thread, throwable)
        }
    }

    fun consume(context: Context): String? {
        val sp = context.applicationContext.getSharedPreferences(NAME, Context.MODE_PRIVATE)
        val text = sp.getString(KEY, null)
        if (text != null) sp.edit().remove(KEY).apply()
        return text
    }
}
