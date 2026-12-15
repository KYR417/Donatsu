package dev.animeapp

import android.content.Context
import android.net.Uri
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import org.libtorrent4j.AnnounceEntry
import org.libtorrent4j.Priority
import org.libtorrent4j.SessionHandle
import org.libtorrent4j.SessionManager
import org.libtorrent4j.TorrentFlags
import org.libtorrent4j.TorrentHandle
import org.libtorrent4j.TorrentInfo
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Online mode for the Player: plays a video from a magnet link while it downloads (BitTorrent,
 * via libtorrent4j). Nothing here runs until the first magnet link is added, so the app stays
 * fully offline otherwise.
 *
 * - [add] fetches the torrent's file list. A torrent with one video starts downloading it; of one
 *   with several (a whole season) only the videos asked for with [want] are downloaded. Files are
 *   fetched in order from the start (so playback can begin early), into the app's internal storage.
 * - A video is played from https://player.appassets.androidplatform.net/torrent?id=<id>&f=<index>:
 *   [handle] answers byte ranges and waits for the needed pieces, asking for them first
 *   (piece deadlines), so seeking jumps the download to that spot.
 * - When everything asked for is there it stops sharing (the torrent is paused). A complete video
 *   is a plain file: it plays without the torrent engine and without internet.
 * - The file list is kept, so nothing has to ask the network for it again.
 *
 * JavaScript name: AnimeAppTorrent (only in the Player's WebView).
 */
class TorrentStreamer(context: Context) {

    companion object {
        const val JS_NAME = "AnimeAppTorrent"
        private const val TAG = "AnimeAppTorrent"
        private const val PREFS = "torrents"
        private const val METADATA_TIMEOUT_S = 120
        private const val READ_AHEAD_BYTES = 12L * 1024 * 1024 // ~1 minute of a typical episode
        private const val PIECE_WAIT_MS = 180_000L
        private val VIDEO = Regex("""\.(mp4|m4v|mkv|webm|mov|avi|ts)$""", RegexOption.IGNORE_CASE)
    }

    private class Video(val index: Int, val name: String, val path: String, val size: Long)

    private class Item(val id: String, val magnet: String) {
        @Volatile var name: String? = null
        @Volatile var videos: List<Video> = emptyList()
        @Volatile var info: TorrentInfo? = null
        @Volatile var handle: TorrentHandle? = null
        @Volatile var error: String? = null
        /** The video being watched goes before the others. */
        @Volatile var first = -1
        var running = false
        // By index within the torrent. A video is in one of them, or in none (not asked for).
        val wanted: MutableSet<Int> = ConcurrentHashMap.newKeySet()
        val done: MutableSet<Int> = ConcurrentHashMap.newKeySet()

        fun video(index: Int) = videos.firstOrNull { it.index == index }
    }

    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    // Internal storage: libtorrent maps files into memory, which the shared-storage layer
    // (FUSE, used for Android/data/) does not handle well; on the emulator it crashed.
    private val saveDir = File(context.filesDir, "torrents")
    private val items = ConcurrentHashMap<String, Item>()
    private val worker = Executors.newCachedThreadPool()
    @Volatile private var session: SessionManager? = null
    private var restored = false

    private fun session(): SessionManager = synchronized(this) {
        session ?: SessionManager(false).also {
            it.start()
            session = it
        }
    }

    // -----------------------------------------------------------------------------------------
    // JavaScript bridge
    // -----------------------------------------------------------------------------------------

    /** Starts a magnet link. Returns its id, or "" if the text is not a magnet link. */
    @JavascriptInterface
    fun add(magnet: String): String {
        val text = magnet.trim()
        val id = idOf(text) ?: return ""
        restore()
        if (items[id] == null || items[id]?.error != null) {
            start(Item(id, text))
            saveList()
        }
        return id
    }

    /** JSON list of all torrents (see [describe]), newest first. Re-adds saved ones once. */
    @JavascriptInterface
    fun list(): String {
        restore()
        val result = JSONArray()
        for (id in savedIds().reversed()) items[id]?.let { result.put(describe(it)) }
        return result.toString()
    }

    /** JSON status of one torrent, or "null". */
    @JavascriptInterface
    fun status(id: String): String {
        restore()
        return items[id]?.let { describe(it).toString() } ?: "null"
    }

    /** Downloads these videos too (JSON list of their indexes); with one, it goes before the others. */
    @JavascriptInterface
    fun want(id: String, indexes: String) {
        restore()
        val item = items[id] ?: return
        val asked = JSONArray(indexes).let { list -> (0 until list.length()).map { list.getInt(it) } }
            .filter { item.video(it) != null }
        synchronized(item) {
            item.wanted += asked.filter { it !in item.done }
            if (asked.size == 1) item.first = asked[0]
            item.error = null
            save(item)
            if (item.running) prioritize(item)
        }
        run(item)
    }

    /** Deletes one video, also half downloaded; with the last one chosen the torrent goes too. */
    @JavascriptInterface
    fun removeVideo(id: String, index: Int) {
        restore()
        val item = items[id] ?: return
        val video = item.video(index) ?: return
        val empty = synchronized(item) {
            item.wanted -= index
            item.done -= index
            save(item)
            // The engine would go on believing it has this file: it starts anew for the others.
            item.handle?.takeIf { it.isValid }?.let { session().remove(it) }
            item.handle = null
            delete(video)
            item.wanted.isEmpty() && item.done.isEmpty()
        }
        if (empty) remove(id)
    }

    /** Stops a torrent and deletes its downloaded files. */
    @JavascriptInterface
    fun remove(id: String) {
        val item = items.remove(id) ?: return
        saveList()
        prefs.edit().remove(filesKey(id)).apply()
        worker.execute {
            item.handle?.let { handle ->
                try {
                    session().remove(handle, SessionHandle.DELETE_FILES)
                } catch (e: Exception) {
                    Log.w(TAG, "Remove failed: ${e.message}")
                }
            }
            item.videos.forEach(::delete)
            infoFile(id).delete()
            File(saveDir, ".$id.parts").delete() // pieces shared with files that were not asked for
        }
    }

    /** Deletes a video's file, and its folders when nothing else is in them. */
    private fun delete(video: Video) {
        var file = File(saveDir, video.path)
        file.delete()
        while (true) {
            file = file.parentFile ?: return
            if (file == saveDir || !file.delete()) return
        }
    }

    // -----------------------------------------------------------------------------------------
    // Downloading
    // -----------------------------------------------------------------------------------------

    private fun start(item: Item) {
        load(item)
        items[item.id] = item
        // Nothing left to download: no need for the torrent engine.
        if (item.videos.isEmpty() || item.wanted.isNotEmpty()) run(item)
    }

    /** Works on [item] until everything asked for is there. */
    private fun run(item: Item) {
        synchronized(item) {
            if (item.running) return
            item.running = true
        }
        worker.execute {
            try {
                val info = item.info ?: fetchInfo(item)
                if (items[item.id] !== item) return@execute // removed meanwhile
                item.info = info
                if (item.videos.isEmpty()) listVideos(item, info)
                while (items[item.id] === item) {
                    synchronized(item) {
                        noteFinished(item)
                        if (item.wanted.isEmpty()) {
                            item.handle?.takeIf { it.isValid }?.pause()
                            item.running = false
                            return@execute
                        }
                        if (item.handle?.isValid != true) open(item, info)
                    }
                    Thread.sleep(1000)
                }
            } catch (_: InterruptedException) {
                // The app closes.
            } catch (e: Exception) {
                Log.w(TAG, "Torrent ${item.id} failed: ${e.message}")
                item.error = e.message ?: "Gagal memulai torrent."
                synchronized(item) { item.running = false }
            }
        }
    }

    private fun fetchInfo(item: Item): TorrentInfo {
        saveDir.mkdirs()
        val kept = infoFile(item.id)
        if (kept.exists()) return TorrentInfo.bdecode(kept.readBytes())
        val data = session().fetchMagnet(item.magnet, METADATA_TIMEOUT_S, saveDir)
            ?: throw IllegalStateException("Tidak ada yang membagikan torrent ini (waktu habis).")
        val info = TorrentInfo.bdecode(data)
        if (items[item.id] === item) kept.writeBytes(data)
        return info
    }

    private fun listVideos(item: Item, info: TorrentInfo) {
        val files = info.files()
        val all = (0 until files.numFiles()).filter { !files.padFileAt(it) }
        if (all.isEmpty()) throw IllegalStateException("Torrent ini kosong.")
        val videos = all.filter { VIDEO.containsMatchIn(files.fileName(it)) }
            .map { Video(it, files.fileName(it), files.filePath(it), files.fileSize(it)) }
        if (videos.isEmpty()) throw IllegalStateException("Tidak ada file video di torrent ini.")
        synchronized(item) {
            if (videos.size == 1) item.wanted += videos[0].index
            // Begun by an earlier version of the app, which kept no list.
            else item.wanted += videos.filter { File(saveDir, it.path).length() > 0 }.map { it.index }
            item.name = info.name()
            item.videos = videos
            save(item)
        }
    }

    private fun open(item: Item, info: TorrentInfo) {
        session().download(info, saveDir, null, priorities(item, info), null, TorrentFlags.SEQUENTIAL_DOWNLOAD)
        val handle = session().find(info.infoHash()) ?: throw IllegalStateException("Torrent tidak bisa dimulai.")
        handle.unsetFlags(TorrentFlags.AUTO_MANAGED) // or the engine starts a paused one again
        // The file list does not say where to find the others: that is in the magnet link.
        for (tracker in magnetValues(item.magnet, "tr")) handle.addTracker(AnnounceEntry(tracker))
        for (seed in magnetValues(item.magnet, "ws")) handle.addUrlSeed(seed)
        handle.resume()
        item.handle = handle
    }

    private fun priorities(item: Item, info: TorrentInfo) = Array(info.files().numFiles()) {
        when (it) {
            !in item.wanted -> if (it in item.done) Priority.DEFAULT else Priority.IGNORE
            item.first -> Priority.TOP_PRIORITY
            else -> Priority.DEFAULT
        }
    }

    /** After a change in what is asked for. */
    private fun prioritize(item: Item) {
        val handle = item.handle?.takeIf { it.isValid } ?: return
        val info = item.info ?: return
        handle.prioritizeFiles(priorities(item, info))
        if (item.wanted.isEmpty()) handle.pause() else handle.resume()
    }

    private fun noteFinished(item: Item) {
        val handle = item.handle?.takeIf { it.isValid } ?: return
        val progress = handle.fileProgress(TorrentHandle.PIECE_GRANULARITY)
        val ready = item.videos.filter {
            it.index in item.wanted && (progress.getOrNull(it.index) ?: 0L) >= it.size &&
                File(saveDir, it.path).length() >= it.size
        }.map { it.index }
        if (ready.isEmpty()) return
        item.done += ready
        item.wanted -= ready.toSet()
        save(item)
    }

    private fun describe(item: Item): JSONObject {
        val json = JSONObject().put("id", item.id).put("name", item.name ?: displayName(item.magnet))
        if (item.error != null) json.put("state", "error").put("error", item.error)
        else json.put("state", if (item.videos.isEmpty()) "metadata" else "ready")
        val handle = item.handle?.takeIf { it.isValid && item.wanted.isNotEmpty() }
        val progress = handle?.fileProgress(TorrentHandle.PIECE_GRANULARITY)
        if (handle != null) {
            val status = handle.status()
            json.put("downloadRate", status.downloadPayloadRate()).put("peers", status.numPeers())
        }
        val videos = JSONArray()
        for (video in item.videos) {
            val finished = video.index in item.done
            val wanted = video.index in item.wanted
            val one = JSONObject()
                .put("index", video.index)
                .put("name", video.name)
                .put("folder", video.path.substringBeforeLast('/', "").substringAfter('/', ""))
                .put("size", video.size)
                .put("done", if (finished) video.size else progress?.getOrNull(video.index) ?: 0L)
                .put("state", if (finished) "finished" else if (wanted) "downloading" else "idle")
            if (finished || (wanted && handle != null)) one.put("url", "/torrent?id=${Uri.encode(item.id)}&f=${video.index}")
            videos.put(one)
        }
        return json.put("videos", videos)
    }

    // -----------------------------------------------------------------------------------------
    // Playing: https://<player host>/torrent?id=<id>&f=<index>
    // -----------------------------------------------------------------------------------------

    fun handle(url: Uri, request: WebResourceRequest): WebResourceResponse? {
        if (url.scheme != "https" || url.host != LocalAssetServer.PLAYER_HOST || url.path != "/torrent") return null
        val item = url.getQueryParameter("id")?.let { items[it] } ?: return status(404, "Not Found")
        val video = url.getQueryParameter("f")?.toIntOrNull()?.let(item::video) ?: return status(404, "Not Found")
        val complete = video.index in item.done
        val info = item.info
        val handle = item.handle
        if (!complete && (info == null || handle == null)) return status(503, "Service Unavailable")

        val file = File(saveDir, video.path)
        val size = video.size
        val range = request.requestHeaders.entries
            .firstOrNull { it.key.equals("Range", ignoreCase = true) }?.value
            ?.let { Regex("""bytes=(\d*)-(\d*)""").find(it) }
        var start = 0L
        var end = size - 1
        if (range != null) {
            val (from, to) = range.destructured
            if (from.isEmpty()) {
                start = maxOf(0, size - (to.toLongOrNull() ?: 0))
            } else {
                start = from.toLong()
                if (to.isNotEmpty()) end = minOf(size - 1, to.toLong())
            }
            if (start >= size || start > end) {
                return WebResourceResponse(
                    "video/mp4", null, 416, "Range Not Satisfiable",
                    mapOf("Content-Range" to "bytes */$size"), ByteArrayInputStream(ByteArray(0)),
                )
            }
        }
        // As in MediaLibrary: the stream starts at byte 0 and WebView skips to `start` itself.
        val stream = if (complete) {
            try {
                MediaLibrary.Limited(FileInputStream(file), end + 1)
            } catch (_: IOException) {
                return status(404, "Not Found")
            }
        } else {
            // Ask for the requested spot first (a seek), before WebView starts reading.
            PieceStream(item, video.index, handle!!, info!!, file, end).also { it.prioritize(start) }
        }

        val name = video.name.lowercase()
        val mime = when {
            name.endsWith(".mkv") -> "video/x-matroska"
            name.endsWith(".webm") -> "video/webm"
            else -> "video/mp4"
        }
        val headers = mutableMapOf(
            "Accept-Ranges" to "bytes",
            "Content-Length" to (end - start + 1).toString(),
            "Cache-Control" to "no-store",
        )
        return if (range != null) {
            headers["Content-Range"] = "bytes $start-$end/$size"
            WebResourceResponse(mime, null, 206, "Partial Content", headers, stream)
        } else {
            WebResourceResponse(mime, null, 200, "OK", headers, stream)
        }
    }

    /**
     * Reads the video file from disk, waiting for each piece to arrive. Positions are within
     * the video file; the stream ends after byte [last].
     */
    private inner class PieceStream(
        private val item: Item,
        private val index: Int,
        private val handle: TorrentHandle,
        info: TorrentInfo,
        private val file: File,
        private val last: Long,
    ) : InputStream() {
        private val pieceLength = info.pieceLength().toLong()
        private val fileOffset = info.files().fileOffset(index)
        private val lastPiece = info.files().lastPieceIndexAtFile(index)
        private val readAhead = maxOf(4, (READ_AHEAD_BYTES / pieceLength).toInt())
        private var lastPrioritized = -1
        private val msPerPiece = (pieceLength * 1000 / (300 * 1024)).toInt().coerceAtLeast(50)
        private var position = 0L
        private var disk: RandomAccessFile? = null
        @Volatile private var closed = false

        private fun pieceAt(position: Long) = ((fileOffset + position) / pieceLength).toInt()

        /** Puts the pieces from [position] on top of the download queue. */
        fun prioritize(position: Long) {
            val first = pieceAt(position)
            lastPrioritized = first
            for (i in 0 until readAhead) {
                val piece = first + i
                if (piece > lastPiece) break
                // Deadlines spaced like playback (~300 KB/s), so the nearest pieces come first.
                if (!handle.havePiece(piece)) handle.setPieceDeadline(piece, 200 + i * msPerPiece)
            }
        }

        private fun waitFor(piece: Int): Boolean {
            if (handle.havePiece(piece)) return true
            prioritize(position)
            val until = System.currentTimeMillis() + PIECE_WAIT_MS
            while (!closed && items[item.id] === item && (index in item.wanted || index in item.done) && System.currentTimeMillis() < until) {
                if (handle.havePiece(piece)) return true
                Thread.sleep(100)
            }
            return false
        }

        override fun read(): Int {
            val one = ByteArray(1)
            return if (read(one, 0, 1) <= 0) -1 else one[0].toInt() and 0xff
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            if (closed || position > last) return -1
            if (length == 0) return 0
            val piece = pieceAt(position)
            // Entering a new piece: keep the stretch ahead of the viewer on top of the queue.
            if (piece != lastPrioritized) prioritize(position)
            if (!waitFor(piece)) return -1
            val pieceEnd = (piece + 1L) * pieceLength - fileOffset // first byte after this piece
            val count = minOf(length.toLong(), last + 1 - position, pieceEnd - position).toInt()
            val raf = disk ?: RandomAccessFile(file, "r").also { disk = it }
            raf.seek(position)
            val read = raf.read(buffer, offset, count)
            if (read > 0) position += read
            return read
        }

        override fun skip(count: Long): Long {
            val skipped = minOf(maxOf(count, 0), last + 1 - position)
            position += skipped
            return skipped
        }

        override fun available(): Int = 0

        override fun close() {
            closed = true
            disk?.close()
        }
    }

    // -----------------------------------------------------------------------------------------
    // Saved list (magnet links survive closing the app; the files stay in the app's storage)
    // -----------------------------------------------------------------------------------------

    @Synchronized
    private fun restore() {
        if (restored) return
        restored = true
        val saved = prefs.getString("list", null) ?: return
        try {
            val array = JSONArray(saved)
            for (i in 0 until array.length()) {
                val magnet = array.getString(i)
                val id = idOf(magnet) ?: continue
                if (items[id] == null) start(Item(id, magnet))
            }
        } catch (_: Exception) {
        }
    }

    private fun savedIds(): List<String> = try {
        val array = JSONArray(prefs.getString("list", "[]"))
        (0 until array.length()).mapNotNull { idOf(array.getString(it)) }
    } catch (_: Exception) {
        emptyList()
    }

    private fun saveList() {
        val known = savedIds()
        val order = known.filter { items.containsKey(it) } + items.keys.filter { it !in known }
        val array = JSONArray()
        for (id in order) items[id]?.let { array.put(it.magnet) }
        prefs.edit().putString("list", array.toString()).apply()
    }

    private fun filesKey(id: String) = "files $id"
    private fun infoFile(id: String) = File(saveDir, "${id.filter(Char::isLetterOrDigit)}.torrent")

    /** What [item] holds, and which of it is asked for, complete or deleted. */
    private fun save(item: Item) {
        val videos = JSONArray()
        for (v in item.videos) {
            videos.put(JSONObject().put("index", v.index).put("name", v.name).put("path", v.path).put("size", v.size))
        }
        val json = JSONObject().put("name", item.name).put("videos", videos)
            .put("wanted", JSONArray(item.wanted)).put("done", JSONArray(item.done))
        if (items[item.id] === item) prefs.edit().putString(filesKey(item.id), json.toString()).apply()
    }

    private fun load(item: Item) {
        try {
            val json = JSONObject(prefs.getString(filesKey(item.id), null) ?: return)
            fun numbers(key: String) = json.getJSONArray(key).let { list -> (0 until list.length()).map { list.getInt(it) } }
            val list = json.getJSONArray("videos")
            item.name = json.optString("name").ifEmpty { null }
            item.videos = (0 until list.length()).map { list.getJSONObject(it) }
                .map { Video(it.getInt("index"), it.getString("name"), it.getString("path"), it.getLong("size")) }
            item.wanted += numbers("wanted")
            item.done += numbers("done")
            // A file that is gone or cut short is fetched again when asked for.
            item.done.removeAll { index -> item.video(index).let { it == null || File(saveDir, it.path).length() < it.size } }
        } catch (e: Exception) {
            Log.w(TAG, "Unreadable list of ${item.id}: ${e.message}")
            item.videos = emptyList()
        }
    }

    /** Every value of one parameter of a magnet link ("tr": trackers, "ws": web addresses). */
    private fun magnetValues(magnet: String, key: String): List<String> =
        magnet.substringAfter('?').split('&')
            .filter { it.substringBefore('=').substringBefore('.') == key }
            .mapNotNull { Uri.decode(it.substringAfter('=', "")).ifEmpty { null } }
            .distinct()

    private fun idOf(magnet: String): String? {
        if (!magnet.startsWith("magnet:?", ignoreCase = true)) return null
        return Regex("""xt=urn:bt(?:ih|mh):([^&]+)""", RegexOption.IGNORE_CASE)
            .find(magnet)?.groupValues?.get(1)?.lowercase()
    }

    private fun displayName(magnet: String): String =
        Regex("""[?&]dn=([^&]+)""").find(magnet)?.groupValues?.get(1)?.let(Uri::decode) ?: "Torrent"

    private fun status(code: Int, reason: String) =
        WebResourceResponse("text/plain", "utf-8", code, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))

    /** Stops the network when the app closes (the download continues next time). */
    fun shutdown() {
        worker.shutdownNow()
        session?.stop()
        session = null
    }
}
