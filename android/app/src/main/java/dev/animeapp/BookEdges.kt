package dev.animeapp

import android.webkit.JavascriptInterface
import androidx.core.graphics.Insets

/**
 * Tells a page that fills the whole screen (a book, a video) what else is there: the camera (text
 * must not lie under it) and the bars. Given to the page as CSS variables and window.animeAppBars,
 * followed by an "animeapp-edges" event when they change (the phone was turned).
 */
class BookEdges(private val density: Float, private val run: (script: String) -> Unit) {

    companion object {
        const val JS_NAME = "AnimeAppEdges"
        const val START_SCRIPT =
            "(function(){if(window.top!==window||!window.AnimeAppEdges)return;" +
                "var sides=['left','top','right','bottom'];" +
                "window.animeAppEdges=function(text){var n=text.split(',').map(Number);window.animeAppBars={left:n[4],top:n[5]};" +
                "sides.forEach(function(side,i){document.documentElement.style.setProperty('--animeapp-cutout-'+side,n[i]+'px');});" +
                "document.documentElement.style.setProperty('--animeapp-bar-bottom',n[6]+'px');" +
                "window.dispatchEvent(new Event('animeapp-edges'));};" +
                "animeAppEdges(AnimeAppEdges.get());})();"
    }

    @Volatile
    private var text = "0,0,0,0,0,0,0"

    /** In px of the screen. */
    fun set(camera: Insets, bars: Insets) {
        val next = listOf(camera.left, camera.top, camera.right, camera.bottom, bars.left, bars.top, bars.bottom)
            .joinToString(",") { (it / density).toString() }
        if (next == text) return
        text = next
        run("window.animeAppEdges&&animeAppEdges('$next')")
    }

    @JavascriptInterface
    fun get(): String = text
}
