package dev.animeapp

import android.content.Context
import android.webkit.JavascriptInterface

/**
 * The app's language: Indonesian ("id"), English ("en") or Japanese ("ja"). Saved in SharedPreferences.
 *
 * Web pages are translated by assets/animeapp/i18n.js, which reads the language from here.
 * Native texts choose with [pick].
 */
class AppLanguage(context: Context, private val onChange: () -> Unit) {

    companion object {
        const val JS_NAME = "AnimeAppLanguage"
        private val LANGUAGES = setOf("id", "en", "ja")

        /** Switches a page already loaded (new pages ask [get] themselves). */
        fun script(language: String) = "window.AnimeAppI18n&&window.AnimeAppI18n.set('$language');"
    }

    private val prefs = context.getSharedPreferences("ui", Context.MODE_PRIVATE)

    @Volatile
    var current: String = prefs.getString("language", null)?.takeIf { it in LANGUAGES } ?: "id"
        private set

    fun pick(indonesian: String, english: String, japanese: String): String = when (current) {
        "en" -> english
        "ja" -> japanese
        else -> indonesian
    }

    // ---- JavaScript bridge (all our WebViews) ----

    @JavascriptInterface
    fun get(): String = current

    @JavascriptInterface
    fun set(language: String) {
        if (language !in LANGUAGES || language == current) return
        current = language
        prefs.edit().putString("language", language).apply()
        onChange()
    }
}
