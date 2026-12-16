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
        /** The app's colour until another is chosen: Discord's blurple. */
        private const val ACCENT = "#5865f2"
        private val HEX = Regex("#[0-9a-f]{6}")

        private val MODES = setOf("system", "dark", "light")

        /** The chosen colours as CSS variables on <html> (see theme.css). */
        private const val COLORS_SCRIPT =
            "(function(){try{var s=document.documentElement.style,c=JSON.parse(window.AnimeAppTheme.colors());" +
                "s.setProperty('--user-accent',c.accent);s.setProperty('--user-ink',c.ink);" +
                "if(c.seek)s.setProperty('--user-seek',c.seek);else s.removeProperty('--user-seek');}catch(e){}})();"

        /** Sets the theme on a page already loaded (the start script covers new pages). */
        fun script(resolved: String) =
            "document.documentElement.dataset.animeappTheme='$resolved';" + COLORS_SCRIPT +
                "window.dispatchEvent(new Event('animeapp-theme'));"

        /** At document start, in every frame: the theme before anything is drawn. */
        const val START_SCRIPT =
            "(function(){try{var t=window.AnimeAppTheme&&window.AnimeAppTheme.resolved();" +
                "document.documentElement.dataset.animeappTheme=t||'dark';}catch(e){}})();" + COLORS_SCRIPT +
                // The dictionary popup is a frame that stays: it looks at the colours again each time it opens.
                "if(window!==window.top)window.addEventListener('animeapp-popup',function(){$COLORS_SCRIPT});"
    }

    /** Native colours for one theme (the web pages use matching CSS). */
    data class Palette(
        val dark: Boolean,
        val page: Int,
        val bar: Int,
        val idle: Int,
        val active: Int,
        val accent: Int,
        val text: Int,
    )

    private val prefs = context.getSharedPreferences("ui", Context.MODE_PRIVATE)

    /** "system", "dark" or "light". */
    var mode: String = prefs.getString("theme", "system").takeIf { it in MODES } ?: "system"
        private set

    /** The app's colour, "#rrggbb": what is chosen, the floating button. */
    @Volatile
    private var accent: String = prefs.getString("accent", null)?.takeIf(HEX::matches) ?: ACCENT

    /** The colour of the video's time bar; "" is the app's colour. */
    @Volatile
    private var seek: String = prefs.getString("seek", null)?.takeIf(HEX::matches) ?: ""

    /** Text and icons on the app's colour: white, or dark on a light colour. */
    private val ink: Int
        get() = if (Color.luminance(Color.parseColor(accent)) > 0.42f) Color.rgb(30, 31, 34) else Color.WHITE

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
                active = ink,
                accent = Color.parseColor(accent),
                text = Color.rgb(242, 243, 245),
            )
        } else {
            Palette(
                dark = false,
                page = Color.rgb(255, 255, 255),
                bar = Color.rgb(242, 243, 245),
                idle = Color.rgb(92, 94, 102),
                active = ink,
                accent = Color.parseColor(accent),
                text = Color.rgb(30, 31, 34),
            )
        }

    /** The same around the Watch tab, which follows DESIGN.md already (watch.css). */
    val watchPalette: Palette
        get() = if (isDark) {
            palette.copy(
                page = Color.rgb(18, 18, 18),
                bar = Color.rgb(28, 28, 28),
                idle = Color.rgb(179, 179, 179),
                text = Color.rgb(245, 245, 245),
            )
        } else {
            palette.copy(
                bar = Color.rgb(243, 243, 243),
                idle = Color.rgb(92, 92, 92),
                text = Color.rgb(26, 26, 26),
            )
        }

    // ---- JavaScript bridge (all our WebViews) ----

    @JavascriptInterface
    fun mode(): String = mode

    @JavascriptInterface
    fun resolved(): String = resolvedName

    /** The colours for the pages. */
    @JavascriptInterface
    fun colors(): String =
        """{"accent":"$accent","seek":"$seek","ink":"${String.format("#%06x", ink and 0xFFFFFF)}"}"""

    /** Chooses the app's colour and the time bar's ("" = the app's). */
    @JavascriptInterface
    fun setColors(newAccent: String, newSeek: String) {
        if (!HEX.matches(newAccent) || (newSeek != "" && !HEX.matches(newSeek))) return
        accent = newAccent
        seek = newSeek
        prefs.edit().putString("accent", accent).putString("seek", seek).apply()
        onChange()
    }

    /** Chooses the theme: "system", "dark" or "light". */
    @JavascriptInterface
    fun set(newMode: String) {
        if (newMode !in MODES || newMode == mode) return
        mode = newMode
        prefs.edit().putString("theme", newMode).apply()
        onChange()
    }
}
