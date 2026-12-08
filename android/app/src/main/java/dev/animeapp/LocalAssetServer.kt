package dev.animeapp

import android.content.res.AssetManager
import android.net.Uri
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * Serves files bundled in the APK (assets/<root>/...) to the WebView as if they
 * came from a real website at https://<host>/.
 *
 * Using a fake https origin (instead of file://) gives the pages a "secure
 * context", so IndexedDB (books, dictionaries) works normally. Nothing goes to
 * the internet: every request for this host is answered from the APK.
 *
 * - ttsu:    https://appassets.androidplatform.net/          (assets/ttsu)
 * - Yomitan: https://yomitan.appassets.androidplatform.net/  (assets/yomitan)
 * - asbplayer: https://asbplayer.appassets.androidplatform.net/  (assets/asbplayer)
 */
class LocalAssetServer(
    private val assets: AssetManager,
    val host: String,
    private val root: String,
    /** SvelteKit-style routing: unknown pages are answered by 404.html. */
    private val spaFallback: Boolean,
    /** Allow other local origins to load these files (Yomitan's scripts run inside ttsu). */
    private val allowCrossOrigin: Boolean,
) {
    val origin: String get() = "https://$host"

    companion object {
        const val TTSU_HOST = "appassets.androidplatform.net"
        const val YOMITAN_HOST = "yomitan.appassets.androidplatform.net"
        const val ASBPLAYER_HOST = "asbplayer.appassets.androidplatform.net"

        private val MIME_TYPES = mapOf(
            "html" to "text/html",
            "js" to "text/javascript",
            "mjs" to "text/javascript",
            "css" to "text/css",
            "json" to "application/json",
            "webmanifest" to "application/manifest+json",
            "svg" to "image/svg+xml",
            "png" to "image/png",
            "jpg" to "image/jpeg",
            "jpeg" to "image/jpeg",
            "gif" to "image/gif",
            "webp" to "image/webp",
            "ico" to "image/x-icon",
            "woff" to "font/woff",
            "woff2" to "font/woff2",
            "ttf" to "font/ttf",
            "otf" to "font/otf",
            "wasm" to "application/wasm",
            "txt" to "text/plain",
            "map" to "application/json",
        )
        private val FONT_TYPES = setOf("woff", "woff2", "ttf", "otf")
        private val TEXT_TYPES = setOf("html", "js", "mjs", "css", "json", "webmanifest", "svg", "txt", "map")
    }

    /** Returns a response for our own host, or null to let other URLs through. */
    fun handle(url: Uri): WebResourceResponse? {
        if (url.scheme != "https" || url.host != host) return null

        val path = (url.path ?: "/").trimStart('/')
        if (path.split('/').any { it == ".." }) return notFound()

        val lastSegment = path.substringAfterLast('/')
        val looksLikePage = !lastSegment.contains('.')

        val candidates = when {
            path.isEmpty() -> listOf("index.html")
            path.endsWith("/") -> listOf("${path}index.html", "${path.trimEnd('/')}.html")
            looksLikePage -> listOf("$path.html", path)
            else -> listOf(path)
        }
        for (candidate in candidates) {
            open(candidate)?.let { return it }
        }

        return if (spaFallback && looksLikePage) open("404.html") ?: notFound() else notFound()
    }

    private fun open(relativePath: String): WebResourceResponse? {
        val stream = try {
            assets.open("$root/$relativePath")
        } catch (_: IOException) {
            return null
        }
        val ext = relativePath.substringAfterLast('.', "").lowercase()
        val mime = MIME_TYPES[ext] ?: "application/octet-stream"
        val encoding = if (ext in TEXT_TYPES) "utf-8" else null
        return WebResourceResponse(mime, encoding, 200, "OK", headers(ext), stream)
    }

    // Fonts may always be shared: the dictionary popup (another origin) uses ttsu's fonts.
    private fun headers(ext: String = ""): Map<String, String> =
        if (allowCrossOrigin || ext in FONT_TYPES) mapOf("Access-Control-Allow-Origin" to "*") else emptyMap()

    private fun notFound() = WebResourceResponse(
        "text/plain", "utf-8", 404, "Not Found", headers(),
        ByteArrayInputStream(ByteArray(0)),
    )
}
