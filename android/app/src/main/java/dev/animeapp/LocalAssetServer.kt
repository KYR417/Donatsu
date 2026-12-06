package dev.animeapp

import android.content.res.AssetManager
import android.net.Uri
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * Serves the bundled ttsu build (assets/ttsu/...) to the WebView as if it were
 * a real website at https://appassets.androidplatform.net/.
 *
 * Using a fake https origin (instead of file://) gives ttsu a "secure context",
 * so IndexedDB (where books are stored) works normally. Nothing goes to the
 * internet: every request for this host is answered from the APK.
 */
class LocalAssetServer(
    private val assets: AssetManager,
    private val root: String = "ttsu",
) {
    companion object {
        const val HOST = "appassets.androidplatform.net"
        const val ORIGIN = "https://$HOST"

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
        )
        private val TEXT_TYPES = setOf("html", "js", "mjs", "css", "json", "webmanifest", "svg", "txt")
    }

    /** Returns a response for our own host, or null to let other URLs through. */
    fun handle(url: Uri): WebResourceResponse? {
        if (url.scheme != "https" || url.host != HOST) return null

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

        // SvelteKit single-page fallback: unknown pages are routed by 404.html.
        return if (looksLikePage) open("404.html") ?: notFound() else notFound()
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
        return WebResourceResponse(mime, encoding, stream)
    }

    private fun notFound() = WebResourceResponse(
        "text/plain", "utf-8", 404, "Not Found", emptyMap(),
        ByteArrayInputStream(ByteArray(0)),
    )
}
