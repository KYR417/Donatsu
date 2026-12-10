# libtorrent4j: the native library calls back into these classes by name (JNI).
-keep class org.libtorrent4j.** { *; }
-dontwarn org.libtorrent4j.**

# Methods called from the web pages (window.AnimeAppMedia, AnimeAppTorrent, AnimeAppTheme, ...).
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
