package dev.animeapp

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.webkit.JavascriptInterface

/**
 * The app's look: dark, light, or following the phone ("system"). Saved in SharedPreferences.
 *
 * Web pages (Player, User tab, ttsu) read the resolved theme at document start and get
 * `<html data-animeapp-theme="dark|light">`; their CSS (aurora gradient) does the rest.
 * Native parts (bottom bar, Player top bar, system bars) take their colours from [Palette].
 */
class AppTheme(private val context: Context, private val onChange: () -> Unit) {

    companion object {
        const val JS_NAME = "AnimeAppTheme"
        private val MODES = setOf("system", "dark", "light")

        /** Sets the theme on a page already loaded (the start script covers new pages). */
        fun script(resolved: String) =
            "document.documentElement.dataset.animeappTheme='$resolved';" +
                "window.dispatchEvent(new Event('animeapp-theme'));"

        /** At document start, in every frame: the theme before anything is drawn. */
        const val START_SCRIPT =
            "(function(){try{var t=window.AnimeAppTheme&&window.AnimeAppTheme.resolved();" +
                "document.documentElement.dataset.animeappTheme=t||'dark';}catch(e){}})();"
    }

    /** Native colours for one theme (the web pages use matching CSS). */
    data class Palette(
        val dark: Boolean,
        val page: Int,
        val bar: Int,
        val idle: Int,
        val active: Int,
        val text: Int,
    )

    private val prefs = context.getSharedPreferences("ui", Context.MODE_PRIVATE)

    /** "system", "dark" or "light". */
    var mode: String = prefs.getString("theme", "system").takeIf { it in MODES } ?: "system"
        private set

    val isDark: Boolean
        get() = when (mode) {
            "dark" -> true
            "light" -> false
            else -> (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                Configuration.UI_MODE_NIGHT_YES
        }

    val resolvedName: String get() = if (isDark) "dark" else "light"

    val palette: Palette
        get() = if (isDark) {
            Palette(
                dark = true,
                page = Color.rgb(11, 16, 32),
                bar = Color.rgb(17, 22, 42),
                idle = Color.rgb(148, 163, 184),
                active = Color.rgb(147, 197, 253),
                text = Color.rgb(241, 245, 249),
            )
        } else {
            Palette(
                dark = false,
                page = Color.rgb(245, 247, 255),
                bar = Color.rgb(255, 255, 255),
                idle = Color.rgb(100, 116, 139),
                active = Color.rgb(79, 70, 229),
                text = Color.rgb(15, 23, 42),
            )
        }

    // ---- JavaScript bridge (all our WebViews) ----

    @JavascriptInterface
    fun mode(): String = mode

    @JavascriptInterface
    fun resolved(): String = resolvedName

    /** Chooses the theme: "system", "dark" or "light". */
    @JavascriptInterface
    fun set(newMode: String) {
        if (newMode !in MODES || newMode == mode) return
        mode = newMode
        prefs.edit().putString("theme", newMode).apply()
        onChange()
    }
}
