package dev.animeapp

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.os.StatFs
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.FileInputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.Executors
import java.util.zip.Inflater
import java.util.zip.InflaterInputStream

/**
 * Watch history for the Player: videos picked in the Player keep a lasting read permission
 * (Android's "persistable URI permission"), so they can be opened again after the app was
 * closed, without importing or copying them.
 *
 * - The page asks [lastPicked] which files the picker just returned (name, size, uri).
 * - The video is then played from https://player.appassets.androidplatform.net/media?u=<uri>,
 *   answered here with byte ranges (seeking works, nothing is copied).
 *
 * Adding many videos at once (see import.js): a whole folder ([pickFolder], one lasting
 * permission for everything in it) or a .zip ([scanArchive]). A video stored uncompressed in a
 * zip plays straight from the zip: its address is the zip's uri plus "#zip:<offset>:…" (see
 * [ZipPart]). A compressed one is first unpacked into Movies/Donatsu ([extract]).
 * The answers come back as the page event "animeapp-media" ({request, …}).
 *
 * JavaScript name: AnimeAppMedia (only in the Player's WebView).
 */
class MediaLibrary(private val context: Context) {

    companion object {
        private val PICTURE_HOSTS = setOf("media.kitsu.app", "media.kitsu.io", "artworks.thetvdb.com")
        const val JS_NAME = "AnimeAppMedia"
        private const val TAG = "AnimeAppMedia"
        private const val MAX_KEPT = 100 // Android allows a few hundred lasting permissions per app
        private const val MAX_ITEMS = 2000
        private val VIDEO = Regex("""\.(mkv|mp4|webm|m4v|mov|avi|ts|m2ts|ogv|3gp|flv|wmv)$""", RegexOption.IGNORE_CASE)
        private val SUBTITLE = Regex("""\.(srt|vtt|ass|ssa)$""", RegexOption.IGNORE_CASE)
        private val ZIP = Regex("""\.zip$""", RegexOption.IGNORE_CASE)
        private val OTHER_ARCHIVE = Regex("""\.(rar|7z|tar|gz|xz|bz2)$|\.r\d\d$|\.part\d+\.rar$""", RegexOption.IGNORE_CASE)
    }

    /** Set by the activity: opens Android's folder picker; the answer goes to [onFolderPicked]. */
    var openFolderPicker: (() -> Unit)? = null

    /** Set by the activity: runs JavaScript in the Player page. */
    var runScript: ((String) -> Unit)? = null

    /** Folder scans, zip reading and unpacking run here, one at a time. */
    private val worker = Executors.newSingleThreadExecutor()
    private val prefs = context.getSharedPreferences("media-library", Context.MODE_PRIVATE)

    @Volatile
    private var folderRequest: String? = null

    @Volatile
    private var stopExtracting = false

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
        val target = Uri.parse(uri.substringBefore('#'))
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
        // A video in a zip shares the zip's permission with the zip's other videos.
        if ('#' in uri) return
        try {
            context.contentResolver.releasePersistableUriPermission(Uri.parse(uri), Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: Exception) {
        }
    }

    /**
     * Answers https://<player host>/picture?u=<address>: an episode picture from Kitsu's image
     * server, which does not let pages fetch it themselves (no CORS header). Only that server,
     * only pictures, at most 4 MB, so the page can keep it for offline use.
     */
    private fun picture(url: Uri): WebResourceResponse {
        val address = Uri.parse(url.getQueryParameter("u") ?: return status(400, "Bad Request"))
        if (address.scheme != "https" || address.host !in PICTURE_HOSTS) return status(403, "Forbidden")
        return try {
            val connection = java.net.URL(address.toString()).openConnection() as java.net.HttpURLConnection
            connection.connectTimeout = 15_000
            connection.readTimeout = 15_000
            connection.instanceFollowRedirects = false
            val type = connection.contentType.orEmpty().substringBefore(';').trim()
            if (connection.responseCode != 200 || !type.startsWith("image/")) {
                connection.disconnect()
                return status(502, "Bad Gateway")
            }
            val bytes = connection.inputStream.use { input ->
                val out = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(16 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    out.write(buffer, 0, read)
                    if (out.size() > 4 * 1024 * 1024) throw IOException("picture too large")
                }
                out.toByteArray()
            }
            WebResourceResponse(type, null, 200, "OK", mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(bytes))
        } catch (_: Exception) {
            status(502, "Bad Gateway")
        }
    }

    /** Answers https://<player host>/media?u=<content uri> (with Range support), or null. */
    fun handle(url: Uri, request: WebResourceRequest): WebResourceResponse? {
        if (url.scheme == "https" && url.host == LocalAssetServer.PLAYER_HOST && url.path == "/picture") return picture(url)
        if (url.scheme != "https" || url.host != LocalAssetServer.PLAYER_HOST || url.path != "/media") return null
        val address = url.getQueryParameter("u") ?: return status(400, "Bad Request")
        val target = Uri.parse(address.substringBefore('#'))
        val part = ZipPart.parse(address.substringAfter('#', ""))
        if (!isAllowed(target)) return status(403, "Forbidden")

        val pfd = try {
            context.contentResolver.openFileDescriptor(target, "r")
        } catch (_: Exception) {
            null
        } ?: return status(404, "Not Found")
        if (part != null && part.method != 0) return inflated(pfd, part)
        val size = part?.size ?: pfd.statSize.takeIf { it >= 0 } ?: describe(target).second
        val mime = part?.let { mimeOf(it.extension) } ?: context.contentResolver.getType(target) ?: "application/octet-stream"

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
        // In a zip, "byte 0" is where the video starts inside the zip.
        val stream = object : FileInputStream(pfd.fileDescriptor) {
            override fun close() {
                super.close()
                pfd.close()
            }
        }
        if (part != null) stream.channel.position(part.offset)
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
            // Never past the end (in a zip, the next file follows right after).
            WebResourceResponse(mime, null, 200, "OK", headers, if (size >= 0) Limited(stream, size) else stream)
        }
    }

    private fun isAllowed(uri: Uri): Boolean {
        if (uri in picked || uri.toString() in unpacked()) return true
        val address = uri.toString()
        // A file in a picked folder: the folder's permission covers it.
        return context.contentResolver.persistedUriPermissions.any {
            it.isReadPermission && (it.uri == uri || (DocumentsContract.isTreeUri(it.uri) && address.startsWith("${it.uri}/document/")))
        }
    }

    // -----------------------------------------------------------------------------------------
    // Adding many videos: a folder, a zip
    // -----------------------------------------------------------------------------------------

    /** Opens the folder picker; answers {request, cancelled} or {request, name, items}. */
    @JavascriptInterface
    fun pickFolder(request: String) {
        val open = openFolderPicker ?: return answer(request, JSONObject().put("error", "no-picker"))
        folderRequest = request
        open()
    }

    /** Called with the folder picker's answer (null: nothing picked). */
    fun onFolderPicked(tree: Uri?) {
        val request = folderRequest ?: return
        folderRequest = null
        if (tree == null) return answer(request, JSONObject().put("cancelled", true))
        try {
            context.contentResolver.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (e: SecurityException) {
            Log.w(TAG, "No lasting permission for $tree: ${e.message}")
        }
        trimKept()
        worker.execute {
            val reply = JSONObject()
            try {
                val root = DocumentsContract.getTreeDocumentId(tree)
                val items = JSONArray()
                scanFolder(tree, root, "", 0, items)
                reply.put("name", describe(DocumentsContract.buildDocumentUriUsingTree(tree, root)).first)
                reply.put("items", items)
                reply.put("tree", tree.toString())
            } catch (e: Exception) {
                Log.w(TAG, "Folder scan failed", e)
                reply.put("error", "scan")
            }
            answer(request, reply)
        }
    }

    /** Lists the videos and subtitles in a picked zip; answers {request, items} or {request, error}. */
    @JavascriptInterface
    fun scanArchive(request: String, uri: String) {
        worker.execute {
            val reply = JSONObject()
            try {
                val target = Uri.parse(uri)
                if (!isAllowed(target)) throw SecurityException("not allowed")
                val items = JSONArray()
                scanZip(target, "", items)
                reply.put("items", items)
            } catch (e: Exception) {
                Log.w(TAG, "Zip scan failed", e)
                reply.put("error", "zip")
            }
            answer(request, reply)
        }
    }

    /** Free space for unpacking (bytes). */
    @JavascriptInterface
    fun freeSpace(): Long = try {
        StatFs(Environment.getExternalStorageDirectory().path).availableBytes
    } catch (_: Exception) {
        -1
    }

    /**
     * Unpacks compressed videos from zips into Movies/Donatsu/<folder>: [itemsJson] is the list
     * [{uri, name}] from a scan. Sends {request, type: "progress", done, total} on the way and
     * {request, items: [{from, uri, name, size}]} (or cancelled / error) at the end.
     */
    @JavascriptInterface
    fun extract(request: String, itemsJson: String, folder: String) {
        stopExtracting = false
        worker.execute {
            val reply = JSONObject()
            val made = JSONArray()
            try {
                val items = JSONArray(itemsJson)
                val parts = (0 until items.length()).map { items.getJSONObject(it) }
                    .map { it to (ZipPart.parse(it.getString("uri").substringAfter('#', "")) ?: throw IOException("not in a zip")) }
                val total = parts.sumOf { it.second.size }
                var done = 0L
                var lastReport = 0L
                for ((item, part) in parts) {
                    val name = item.getString("name")
                    val target = item.optString("target").ifEmpty { folder }
                    val created = unpack(Uri.parse(item.getString("uri").substringBefore('#')), part, name, target) { count ->
                        done += count
                        val now = System.currentTimeMillis()
                        if (now - lastReport > 250) {
                            lastReport = now
                            answer(request, JSONObject().put("type", "progress").put("done", done).put("total", total))
                        }
                    } ?: break
                    remember(created)
                    made.put(JSONObject().put("from", item.getString("uri")).put("uri", created.toString()).put("name", name).put("size", part.size))
                }
                if (stopExtracting) reply.put("cancelled", true)
                reply.put("items", made)
            } catch (e: Exception) {
                Log.w(TAG, "Unpacking failed", e)
                reply.put("error", if (freeSpace() in 0..(64L shl 20)) "space" else "extract").put("items", made)
            }
            answer(request, reply)
        }
    }

    @JavascriptInterface
    fun cancelExtract() {
        stopExtracting = true
    }

    private fun answer(request: String, reply: JSONObject) {
        reply.put("request", request)
        runScript?.invoke("window.dispatchEvent(new CustomEvent('animeapp-media', { detail: $reply }));")
    }

    private fun scanFolder(tree: Uri, folderId: String, path: String, depth: Int, items: JSONArray) {
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, folderId)
        val columns = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
        )
        val folders = ArrayList<Pair<String, String>>()
        context.contentResolver.query(children, columns, null, null, null)?.use { cursor ->
            while (cursor.moveToNext() && items.length() < MAX_ITEMS) {
                val id = cursor.getString(0) ?: continue
                val name = cursor.getString(1) ?: continue
                if (name.startsWith('.')) continue
                if (cursor.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR) {
                    folders += id to name
                    continue
                }
                val size = if (cursor.isNull(3)) -1L else cursor.getLong(3)
                val uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)
                when {
                    ZIP.containsMatchIn(name) -> try {
                        scanZip(uri, path + name + "/", items)
                    } catch (e: Exception) {
                        Log.w(TAG, "Zip in folder unreadable: $name", e)
                        items.put(item(uri.toString(), name, size, "unreadable", path))
                    }
                    else -> kindOf(name)?.let { items.put(item(uri.toString(), name, size, it, path)) }
                }
            }
        }
        if (depth < 4) for ((id, name) in folders) scanFolder(tree, id, "$path$name/", depth + 1, items)
    }

    private fun scanZip(zip: Uri, path: String, items: JSONArray) {
        val pfd = context.contentResolver.openFileDescriptor(zip, "r") ?: throw IOException("cannot open")
        pfd.use {
            FileInputStream(it.fileDescriptor).use { input ->
                val channel = input.channel
                for (entry in ZipIndex.read(channel)) {
                    if (items.length() >= MAX_ITEMS) break
                    if (entry.isFolder) continue
                    val name = entry.name.substringAfterLast('/')
                    val folder = path + entry.name.substringBeforeLast('/', "").let { if (it.isEmpty()) "" else "$it/" }
                    val kind = kindOf(name) ?: continue
                    if (kind != "video" && kind != "subtitle") {
                        items.put(item(zip.toString(), name, entry.size, kind, folder))
                        continue
                    }
                    if (entry.encrypted || (entry.method != 0 && entry.method != 8)) {
                        items.put(item(zip.toString(), name, entry.size, "unreadable", folder))
                        continue
                    }
                    val part = ZipPart(ZipIndex.dataOffset(channel, entry), entry.packedSize, entry.method, entry.size, name.substringAfterLast('.', "").lowercase())
                    val found = item("$zip#$part", name, entry.size, kind, folder)
                    // Compressed: has to be unpacked before it can be played (seeking needs it).
                    if (kind == "video" && entry.method != 0) found.put("packed", true)
                    items.put(found)
                }
            }
        }
    }

    private fun kindOf(name: String): String? = when {
        VIDEO.containsMatchIn(name) -> "video"
        SUBTITLE.containsMatchIn(name) -> "subtitle"
        OTHER_ARCHIVE.containsMatchIn(name) -> "archive"
        else -> null
    }

    private fun item(uri: String, name: String, size: Long, kind: String, folder: String) =
        JSONObject().put("uri", uri).put("name", name).put("size", size).put("kind", kind).put("folder", folder)

    /** Unpacks one video into Movies/Donatsu/<folder>; null when stopped. */
    private fun unpack(zip: Uri, part: ZipPart, name: String, folder: String, progress: (Long) -> Unit): Uri? {
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mimeOf(part.extension))
            put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_MOVIES}/Donatsu/${safeFolder(folder)}")
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val resolver = context.contentResolver
        val created = try {
            resolver.insert(MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
        } catch (_: IllegalArgumentException) {
            // A type the video collection does not take: Download/Donatsu instead.
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/Donatsu/${safeFolder(folder)}")
            resolver.insert(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
        } ?: throw IOException("cannot create")
        try {
            val pfd = resolver.openFileDescriptor(zip, "r") ?: throw IOException("cannot open zip")
            pfd.use {
                val input = FileInputStream(it.fileDescriptor)
                input.channel.position(part.offset)
                val source = if (part.method == 0) Limited(input, part.packed) else InflaterInputStream(Limited(input, part.packed), Inflater(true), 1 shl 16)
                source.use { from ->
                    (resolver.openOutputStream(created) ?: throw IOException("cannot write")).use { to ->
                        val buffer = ByteArray(1 shl 16)
                        while (true) {
                            if (stopExtracting) {
                                resolver.delete(created, null, null)
                                return null
                            }
                            val count = from.read(buffer)
                            if (count < 0) break
                            to.write(buffer, 0, count)
                            progress(count.toLong())
                        }
                    }
                }
            }
            resolver.update(created, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
            return created
        } catch (e: Exception) {
            resolver.delete(created, null, null)
            throw e
        }
    }

    private fun safeFolder(folder: String) =
        folder.replace(Regex("""[\\/:*?"<>|]+"""), " ").trim().ifEmpty { "Video" }.take(80)

    private fun mimeOf(extension: String) =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension.lowercase())
            ?: if (SUBTITLE.containsMatchIn(".$extension")) "text/plain" else "video/$extension"

    /** Videos this app unpacked: it may always read them. */
    private fun unpacked(): Set<String> = prefs.getStringSet("unpacked", emptySet()) ?: emptySet()

    private fun remember(created: Uri) {
        prefs.edit().putStringSet("unpacked", unpacked() + created.toString()).apply()
    }

    /** A compressed subtitle in a zip: the whole file, unpacked on the way (no byte ranges). */
    private fun inflated(pfd: android.os.ParcelFileDescriptor, part: ZipPart): WebResourceResponse {
        val input = object : FileInputStream(pfd.fileDescriptor) {
            override fun close() {
                super.close()
                pfd.close()
            }
        }
        input.channel.position(part.offset)
        val stream = InflaterInputStream(Limited(input, part.packed), Inflater(true), 1 shl 16)
        val headers = mapOf("Content-Length" to part.size.toString(), "Cache-Control" to "no-store")
        return WebResourceResponse(mimeOf(part.extension), null, 200, "OK", headers, stream)
    }

    /** Where a file lies inside a zip: "zip:<offset>:<packed>:<method>:<size>:<extension>". */
    private data class ZipPart(val offset: Long, val packed: Long, val method: Int, val size: Long, val extension: String) {
        override fun toString() = "zip:$offset:$packed:$method:$size:$extension"

        companion object {
            fun parse(text: String): ZipPart? {
                val parts = text.split(':')
                if (parts.size != 6 || parts[0] != "zip") return null
                return ZipPart(
                    parts[1].toLongOrNull() ?: return null,
                    parts[2].toLongOrNull() ?: return null,
                    parts[3].toIntOrNull() ?: return null,
                    parts[4].toLongOrNull() ?: return null,
                    parts[5],
                )
            }
        }
    }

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
        // A picked folder stays: one permission covers all of its videos.
        val kept = context.contentResolver.persistedUriPermissions
            .filter { !DocumentsContract.isTreeUri(it.uri) }
            .sortedBy { it.persistedTime }
        for (old in kept.dropLast(MAX_KEPT)) forget(old.uri.toString())
    }

    private fun status(code: Int, reason: String) =
        WebResourceResponse("text/plain", "utf-8", code, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))

    /** Reads at most [remaining] bytes of [input]. */
    internal class Limited(input: InputStream, private var remaining: Long) : FilterInputStream(input) {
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
