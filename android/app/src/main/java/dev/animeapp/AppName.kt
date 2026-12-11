package dev.animeapp

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.webkit.JavascriptInterface

/**
 * The app's name on the home screen. Android doesn't let an app take any name it likes, so each
 * name is an <activity-alias> in the manifest, and only the chosen one is switched on.
 *
 * Switching off the alias the app was opened with closes the app, so a new name is only saved at
 * first; [apply] does the switch once the app is off screen.
 */
class AppName(private val context: Context, private val onChange: () -> Unit) {

    companion object {
        const val JS_NAME = "AnimeAppName"
        private const val PREF = "app_name"

        /** Name -> its activity-alias; the first one is on in a new installation. */
        private val ALIASES = linkedMapOf(
            "Donatsu" to "MainActivity",
            "ドーナツ" to "NameKatakana",
        )
        private val FIRST = ALIASES.keys.first()

        /** Names that were once on offer: still in the manifest, or a phone using one would lose its icon. */
        private val RETIRED = listOf("NameDonutsu")
    }

    private val packages = context.packageManager
    private val prefs = context.getSharedPreferences("ui", Context.MODE_PRIVATE)

    val current: String
        get() = prefs.getString(PREF, null)?.takeIf { it in ALIASES } ?: FIRST

    /** Puts the chosen name on the home screen. */
    fun apply() {
        val chosen = ALIASES.getValue(current)
        if (isOn(chosen)) return
        // The new one first: the app is never without an icon.
        turn(chosen, PackageManager.COMPONENT_ENABLED_STATE_ENABLED)
        for (alias in ALIASES.values + RETIRED) {
            if (alias != chosen) turn(alias, PackageManager.COMPONENT_ENABLED_STATE_DISABLED)
        }
    }

    // ---- JavaScript bridge (all our WebViews) ----

    @JavascriptInterface
    fun get(): String = current

    @JavascriptInterface
    fun set(name: String) {
        if (name !in ALIASES || name == current) return
        prefs.edit().putString(PREF, name).apply()
        onChange()
    }

    private fun component(alias: String) = ComponentName(context.packageName, "dev.animeapp.$alias")

    private fun isOn(alias: String) = when (packages.getComponentEnabledSetting(component(alias))) {
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
        PackageManager.COMPONENT_ENABLED_STATE_DEFAULT -> alias == ALIASES[FIRST]
        else -> false
    }

    private fun turn(alias: String, state: Int) =
        packages.setComponentEnabledSetting(component(alias), state, PackageManager.DONT_KILL_APP)
}
