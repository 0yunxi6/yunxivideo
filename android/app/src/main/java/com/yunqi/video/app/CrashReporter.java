package com.yunqi.video.app;

import android.content.Context;
import android.os.Build;
import java.io.File;
import java.io.FileWriter;
import java.io.PrintWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 任务 20.3 / R4.6：捕获未处理异常并写入 getFilesDir()/crash/{timestamp}.log。
 *
 * 写完后调用原 handler 终止进程，避免 ANR；启动时由 MainActivity 扫描并上报到
 * /api/client-errors（见 NativeBridge.reportClientError）。
 */
public final class CrashReporter {

  private static final String DIR = "crash";

  private CrashReporter() {}

  public static void install(final Context appContext) {
    final Context ctx = appContext.getApplicationContext();
    final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
    Thread.setDefaultUncaughtExceptionHandler((thread, ex) -> {
      try {
        File dir = new File(ctx.getFilesDir(), DIR);
        if (!dir.exists()) dir.mkdirs();
        String name = new SimpleDateFormat("yyyyMMdd-HHmmss-SSS", Locale.ROOT).format(new Date());
        File file = new File(dir, name + ".log");
        try (PrintWriter pw = new PrintWriter(new FileWriter(file, false))) {
          pw.println("# 云栖Video Crash Report");
          pw.println("time: " + new Date());
          pw.println("thread: " + thread.getName());
          pw.println("model: " + Build.MANUFACTURER + " " + Build.MODEL);
          pw.println("sdk: " + Build.VERSION.SDK_INT + " (" + Build.VERSION.RELEASE + ")");
          pw.println("appVersion: " + BuildConfig.VERSION_NAME + " (" + BuildConfig.VERSION_CODE + ")");
          pw.println();
          ex.printStackTrace(pw);
        }
      } catch (Throwable ignored) {
        // 写文件失败也要把控制权交回原 handler，避免吞掉崩溃
      }
      if (previous != null) previous.uncaughtException(thread, ex);
      else {
        android.os.Process.killProcess(android.os.Process.myPid());
        System.exit(1);
      }
    });
  }

  /** 启动时扫描未上报的崩溃文件，逐条返回内容；调用方负责上传后删除。 */
  public static File[] pendingReports(Context ctx) {
    File dir = new File(ctx.getFilesDir(), DIR);
    if (!dir.exists()) return new File[0];
    File[] files = dir.listFiles((d, name) -> name.endsWith(".log"));
    return files == null ? new File[0] : files;
  }
}
