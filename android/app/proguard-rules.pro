-keep class com.yunqi.video.app.NativeBridge { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class com.yunqi.video.app.NativeBridge {
    public *;
}
-keepattributes *Annotation*,JavascriptInterface
