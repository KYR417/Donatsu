package dev.animeapp

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.webkit.JavascriptInterface

/**
 * The app's look: dark, light, or following the phone ("system"). Saved in SharedPreferences.
 *
 * Web pages (Player, User tab, ttsu) read the resolved theme at document start and get
 * `<html data-animeapp-theme="dark|light">`; their CSS (Discord's colours) does the rest.
 * Native parts (bottom bar, Player top bar, system bars) take their colours from [Palette].
 */
class AppTheme(private val context: Context, private val onChange: () -> Unit) {

    companion object {
        const val JS_NAME = "AnimeAppTheme"
        /** Discord's blurple: what is chosen, and the floating button. */
        val ACCENT = Color.rgb(88, 101, 242)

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
                page = Color.rgb(49, 51, 56),
                bar = Color.rgb(30, 31, 34),
                idle = Color.rgb(163, 168, 177),
                active = Color.WHITE,
                text = Color.rgb(242, 243, 245),
            )
        } else {
            Palette(
                dark = false,
                page = Color.rgb(255, 255, 255),
                bar = Color.rgb(242, 243, 245),
                idle = Color.rgb(92, 94, 102),
                active = Color.WHITE,
                text = Color.rgb(30, 31, 34),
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
