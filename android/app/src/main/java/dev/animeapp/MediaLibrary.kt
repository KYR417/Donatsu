package dev.animeapp

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.FileInputStream
import java.io.FilterInputStream
import java.io.InputStream

/**
 * Watch history for the Player: videos picked in the Player keep a lasting read permission
 * (Android's "persistable URI permission"), so they can be opened again after the app was
 * closed, without importing or copying them.
 *
 * - The page asks [lastPicked] which files the picker just returned (name, size, uri).
 * - The video is then played from https://player.appassets.androidplatform.net/media?u=<uri>,
 *   answered here with byte ranges (seeking works, nothing is copied).
 *
 * JavaScript name: AnimeAppMedia (only in the Player's WebView).
 */
class MediaLibrary(private val context: Context) {

    companion object {
        const val JS_NAME = "AnimeAppMedia"
        private const val TAG = "AnimeAppMedia"
        private const val MAX_KEPT = 100 // Android allows a few hundred lasting permissions per app
    }

    /** Files from the last picker in the Player (also usable when a lasting permission failed). */
    @Volatile
    private var picked: List<Uri> = emptyList()

    /** Called with the picker's result for the Player. */
    fun onPicked(uris: Array<Uri>?) {
        val list = uris?.toList() ?: return
        for (uri in list) {
            try {
                context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (e: SecurityException) {
                Log.w(TAG, "No lasting permission for $uri: ${e.message}")
            }
        }
        picked = list
        trimKept()
    }

    /** JSON list [{uri, name, size}] of the files the picker just returned. */
    @JavascriptInterface
    fun lastPicked(): String {
        val result = JSONArray()
        for (uri in picked) {
            val (name, size) = describe(uri)
            result.put(JSONObject().put("uri", uri.toString()).put("name", name).put("size", size))
        }
        return result.toString()
    }

    /** True if the file can still be opened (permission kept and file not deleted). */
    @JavascriptInterface
    fun isAvailable(uri: String): Boolean {
        val target = Uri.parse(uri)
        if (!isAllowed(target)) return false
        return try {
            context.contentResolver.openFileDescriptor(target, "r")?.use { true } ?: false
        } catch (_: Exception) {
            false
        }
    }

    /** Gives the lasting permission back (the entry was removed from the history). */
    @JavascriptInterface
    fun forget(uri: String) {
        try {
            context.contentResolver.releasePersistableUriPermission(Uri.parse(uri), Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: Exception) {
        }
    }

    /** Answers https://<player host>/media?u=<content uri> (with Range support), or null. */
    fun handle(url: Uri, request: WebResourceRequest): WebResourceResponse? {
        if (url.scheme != "https" || url.host != LocalAssetServer.PLAYER_HOST || url.path != "/media") return null
        val target = url.getQueryParameter("u")?.let(Uri::parse) ?: return status(400, "Bad Request")
        if (!isAllowed(target)) return status(403, "Forbidden")

        val pfd = try {
            context.contentResolver.openFileDescriptor(target, "r")
        } catch (_: Exception) {
            null
        } ?: return status(404, "Not Found")
        val size = pfd.statSize.takeIf { it >= 0 } ?: describe(target).second
        val mime = context.contentResolver.getType(target) ?: "application/octet-stream"

        val range = request.requestHeaders.entries
            .firstOrNull { it.key.equals("Range", ignoreCase = true) }?.value
            ?.let { Regex("""bytes=(\d*)-(\d*)""").find(it) }
        var start = 0L
        var end = size - 1
        if (range != null && size > 0) {
            val (from, to) = range.destructured
            if (from.isEmpty()) {
                start = maxOf(0, size - (to.toLongOrNull() ?: 0))
            } else {
                start = from.toLong()
                if (to.isNotEmpty()) end = minOf(size - 1, to.toLong())
            }
            if (start >= size || start > end) {
                pfd.close()
                return WebResourceResponse(
                    mime, null, 416, "Range Not Satisfiable",
                    mapOf("Content-Range" to "bytes */$size"), ByteArrayInputStream(ByteArray(0)),
                )
            }
        }

        // The stream starts at byte 0: for a Range request WebView itself skips to `start`
        // (FileInputStream.skip = a fast lseek). It ends after byte `end`.
        val stream = object : FileInputStream(pfd.fileDescriptor) {
            override fun close() {
                super.close()
                pfd.close()
            }
        }
        val length = end - start + 1
        val headers = mutableMapOf(
            "Accept-Ranges" to "bytes",
            "Content-Length" to length.toString(),
            "Cache-Control" to "no-store",
        )
        return if (range != null) {
            headers["Content-Range"] = "bytes $start-$end/$size"
            WebResourceResponse(mime, null, 206, "Partial Content", headers, Limited(stream, end + 1))
        } else {
            WebResourceResponse(mime, null, 200, "OK", headers, stream)
        }
    }

    private fun isAllowed(uri: Uri): Boolean =
        uri in picked ||
            context.contentResolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission }

    private fun describe(uri: Uri): Pair<String, Long> {
        try {
            context.contentResolver.query(
                uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null,
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val name = cursor.getString(0) ?: ""
                    val size = if (cursor.isNull(1)) -1L else cursor.getLong(1)
                    return name to size
                }
            }
        } catch (_: Exception) {
        }
        return (uri.lastPathSegment ?: "") to -1L
    }

    /** Keeps at most [MAX_KEPT] lasting permissions: the oldest are given back. */
    private fun trimKept() {
        val kept = context.contentResolver.persistedUriPermissions.sortedBy { it.persistedTime }
        for (old in kept.dropLast(MAX_KEPT)) forget(old.uri.toString())
    }

    private fun status(code: Int, reason: String) =
        WebResourceResponse("text/plain", "utf-8", code, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))

    /** Reads at most [remaining] bytes of [input]. */
    private class Limited(input: InputStream, private var remaining: Long) : FilterInputStream(input) {
        override fun read(): Int {
            if (remaining <= 0) return -1
            val value = super.read()
            if (value >= 0) remaining--
            return value
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            if (remaining <= 0) return -1
            val count = super.read(buffer, offset, minOf(length.toLong(), remaining).toInt())
            if (count > 0) remaining -= count
            return count
        }

        override fun skip(count: Long): Long {
            val skipped = super.skip(minOf(count, remaining))
            if (skipped > 0) remaining -= skipped
            return skipped
        }

        override fun available(): Int = minOf(super.available().toLong(), remaining).toInt()
    }
}
