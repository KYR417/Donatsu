package dev.animeapp

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.util.Base64
import android.webkit.JavascriptInterface
import androidx.core.graphics.drawable.toBitmap
import java.io.ByteArrayOutputStream

/**
 * The app's name and icon on the home screen. Android doesn't let an app take any name or icon it
 * likes, so each pair is an <activity-alias> in the manifest, and only the chosen one is switched on.
 *
 * Switching off the alias the app was opened with closes the app, so a choice is only saved at
 * first; [apply] does the switch once the app is off screen.
 *
 * A picture of the user's own can't be an alias: it becomes an extra icon, a pinned shortcut.
 */
class AppName(private val context: Context, private val onChange: () -> Unit) {

    companion object {
        const val JS_NAME = "AnimeAppName"
        private const val PREF = "app_name"
        private const val PREF_ICON = "app_icon"

        private val NAMES = listOf("Donatsu", "ドーナツ")
        private val ICONS = linkedMapOf(
            "face" to R.mipmap.ic_launcher,
            "dark" to R.mipmap.ic_launcher_dark,
            "light" to R.mipmap.ic_launcher_light,
        )

        /** (Name, icon) -> its activity-alias; the first one is on in a new installation. */
        private val ALIASES = linkedMapOf(
            ("Donatsu" to "face") to "MainActivity",
            ("ドーナツ" to "face") to "NameKatakana",
            ("Donatsu" to "dark") to "IconDark",
            ("ドーナツ" to "dark") to "IconDarkKatakana",
            ("Donatsu" to "light") to "IconLight",
            ("ドーナツ" to "light") to "IconLightKatakana",
        )
        private val FIRST = ALIASES.values.first()

        /** Names that were once on offer: still in the manifest, or a phone using one would lose its icon. */
        private val RETIRED = listOf("NameDonutsu")
    }

    private val packages = context.packageManager
    private val prefs = context.getSharedPreferences("ui", Context.MODE_PRIVATE)

    val current: String
        get() = prefs.getString(PREF, null)?.takeIf { it in NAMES } ?: NAMES.first()

    private val currentIcon: String
        get() = prefs.getString(PREF_ICON, null)?.takeIf { it in ICONS } ?: ICONS.keys.first()

    /** Puts the chosen name and icon on the home screen. */
    fun apply() {
        val chosen = ALIASES.getValue(current to currentIcon)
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
        if (name !in NAMES || name == current) return
        prefs.edit().putString(PREF, name).apply()
        onChange()
    }

    @JavascriptInterface
    fun icon(): String = currentIcon

    @JavascriptInterface
    fun setIcon(icon: String) {
        if (icon in ICONS) prefs.edit().putString(PREF_ICON, icon).apply()
    }

    /** A picture of an icon in the shape this phone gives its icons, as a data: address. */
    @JavascriptInterface
    fun iconPicture(icon: String): String {
        val drawable = ICONS[icon]?.let(context::getDrawable) ?: return ""
        val png = ByteArrayOutputStream()
        drawable.toBitmap(192, 192).compress(Bitmap.CompressFormat.PNG, 100, png)
        return "data:image/png;base64," + Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP)
    }

    /** Whether this phone's home screen takes an icon with a picture of one's own. */
    @JavascriptInterface
    fun canPin(): Boolean = context.getSystemService(ShortcutManager::class.java)?.isRequestPinShortcutSupported == true

    /** Asks the home screen for an extra icon; [picture] is a square data: address (look.html). */
    @JavascriptInterface
    fun pin(picture: String): Boolean = runCatching {
        val bytes = Base64.decode(picture.substringAfter(','), Base64.DEFAULT)
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return false
        val shortcut = ShortcutInfo.Builder(context, "icon-${System.currentTimeMillis()}")
            .setShortLabel(current)
            .setIcon(Icon.createWithAdaptiveBitmap(bitmap))
            .setIntent(
                Intent(Intent.ACTION_MAIN)
                    .setClassName(context.packageName, "dev.animeapp.AppActivity")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            .build()
        context.getSystemService(ShortcutManager::class.java).requestPinShortcut(shortcut, null)
    }.getOrDefault(false)

    private fun component(alias: String) = ComponentName(context.packageName, "dev.animeapp.$alias")

    private fun isOn(alias: String) = when (packages.getComponentEnabledSetting(component(alias))) {
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
        PackageManager.COMPONENT_ENABLED_STATE_DEFAULT -> alias == FIRST
        else -> false
    }

    private fun turn(alias: String, state: Int) =
        packages.setComponentEnabledSetting(component(alias), state, PackageManager.DONT_KILL_APP)
}
