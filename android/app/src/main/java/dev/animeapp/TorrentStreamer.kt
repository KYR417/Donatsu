package dev.animeapp

import android.content.Context
import android.net.Uri
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import org.libtorrent4j.Priority
import org.libtorrent4j.SessionHandle
import org.libtorrent4j.SessionManager
import org.libtorrent4j.TorrentFlags
import org.libtorrent4j.TorrentHandle
import org.libtorrent4j.TorrentInfo
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.io.RandomAccessFile
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Online mode for the Player: plays a video from a magnet link while it downloads (BitTorrent,
 * via libtorrent4j). Nothing here runs until the first magnet link is added, so the app stays
 * fully offline otherwise.
 *
 * - [add] fetches the torrent's file list, then downloads only its largest video file, in order
 *   from the start (so playback can begin early). Files go to the app's internal storage.
 * - The video is played from https://player.appassets.androidplatform.net/torrent?id=<id>:
 *   [handle] answers byte ranges and waits for the needed pieces, asking for them first
 *   (piece deadlines), so seeking jumps the download to that spot.
 * - When the download is complete it stops sharing (the torrent is paused).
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

    private class Item(val id: String, val magnet: String) {
        @Volatile var info: TorrentInfo? = null
        @Volatile var handle: TorrentHandle? = null
        @Volatile var fileIndex = -1
        @Volatile var file: File? = null
        @Volatile var error: String? = null
        @Volatile var paused = false
    }

    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    // Internal storage: libtorrent maps files into memory, which the shared-storage layer
    // (FUSE, used for Android/data/) does not handle well; on the emulator it crashed.
    private val saveDir = File(context.filesDir, "torrents")
    private val items = ConcurrentHashMap<String, Item>()
    private val worker = Executors.newCachedThreadPool()
    @Volatile private var session: SessionManager? = null
    @Volatile private var restored = false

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
    fun status(id: String): String = items[id]?.let { describe(it).toString() } ?: "null"

    /** Stops a torrent and deletes its downloaded files. */
    @JavascriptInterface
    fun remove(id: String) {
        val item = items.remove(id) ?: return
        saveList()
        worker.execute {
            item.handle?.let { handle ->
                try {
                    session().remove(handle, SessionHandle.DELETE_FILES)
                } catch (e: Exception) {
                    Log.w(TAG, "Remove failed: ${e.message}")
                }
            }
        }
    }

    // -----------------------------------------------------------------------------------------
    // Downloading
    // -----------------------------------------------------------------------------------------

    private fun start(item: Item) {
        items[item.id] = item
        worker.execute {
            try {
                saveDir.mkdirs()
                val data = session().fetchMagnet(item.magnet, METADATA_TIMEOUT_S, saveDir)
                    ?: throw IllegalStateException("Tidak ada yang membagikan torrent ini (waktu habis).")
                val info = TorrentInfo.bdecode(data)
                val files = info.files()
                val index = (0 until files.numFiles())
                    .filter { !files.padFileAt(it) }
                    .sortedWith(compareByDescending<Int> { VIDEO.containsMatchIn(files.fileName(it)) }
                        .thenByDescending { files.fileSize(it) })
                    .firstOrNull() ?: throw IllegalStateException("Torrent ini kosong.")
                if (!VIDEO.containsMatchIn(files.fileName(index))) {
                    throw IllegalStateException("Tidak ada file video di torrent ini.")
                }
                val priorities = Array(files.numFiles()) { if (it == index) Priority.DEFAULT else Priority.IGNORE }
                item.info = info
                item.fileIndex = index
                item.file = File(saveDir, files.filePath(index))
                if (!items.containsKey(item.id)) return@execute // removed meanwhile
                session().download(info, saveDir, null, priorities, null, TorrentFlags.SEQUENTIAL_DOWNLOAD)
                item.handle = session().find(info.infoHash())
                    ?: throw IllegalStateException("Torrent tidak bisa dimulai.")
            } catch (e: Exception) {
                Log.w(TAG, "Torrent ${item.id} failed: ${e.message}")
                item.error = e.message ?: "Gagal memulai torrent."
            }
        }
    }

    private fun describe(item: Item): JSONObject {
        val json = JSONObject().put("id", item.id)
        val info = item.info
        val handle = item.handle
        json.put("name", info?.name() ?: displayName(item.magnet))
        if (item.error != null) return json.put("state", "error").put("error", item.error)
        if (info == null || handle == null || !handle.isValid) return json.put("state", "metadata")

        val files = info.files()
        val size = files.fileSize(item.fileIndex)
        val done = handle.fileProgress(TorrentHandle.PIECE_GRANULARITY).getOrNull(item.fileIndex) ?: 0L
        val status = handle.status()
        val finished = done >= size || status.isFinished
        // Done: stop sharing (the file stays and plays from disk).
        if (finished && !item.paused) {
            handle.pause()
            item.paused = true
        }
        return json
            .put("state", if (finished) "finished" else "downloading")
            .put("fileName", files.fileName(item.fileIndex))
            .put("size", size)
            .put("done", done)
            .put("progress", if (size > 0) done.toDouble() / size else 0.0)
            .put("downloadRate", if (finished) 0 else status.downloadPayloadRate())
            .put("peers", if (finished) 0 else status.numPeers())
            .put("url", "/torrent?id=${Uri.encode(item.id)}")
    }

    // -----------------------------------------------------------------------------------------
    // Playing: https://<player host>/torrent?id=<id>
    // -----------------------------------------------------------------------------------------

    fun handle(url: Uri, request: WebResourceRequest): WebResourceResponse? {
        if (url.scheme != "https" || url.host != LocalAssetServer.PLAYER_HOST || url.path != "/torrent") return null
        val item = url.getQueryParameter("id")?.let { items[it] } ?: return status(404, "Not Found")
        val info = item.info
        val handle = item.handle
        val file = item.file
        if (info == null || handle == null || file == null) return status(503, "Service Unavailable")

        val size = info.files().fileSize(item.fileIndex)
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
        // Ask for the requested spot first (a seek), before WebView starts reading.
        PieceStream(item, handle, info, file, end).prioritize(start)

        val name = info.files().fileName(item.fileIndex).lowercase()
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
        // As in MediaLibrary: the stream starts at byte 0 and WebView skips to `start` itself.
        val stream = PieceStream(item, handle, info, file, end)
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
        private val handle: TorrentHandle,
        info: TorrentInfo,
        private val file: File,
        private val last: Long,
    ) : InputStream() {
        private val pieceLength = info.pieceLength().toLong()
        private val fileOffset = info.files().fileOffset(item.fileIndex)
        private val lastPiece = info.files().lastPieceIndexAtFile(item.fileIndex)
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
            while (!closed && items.containsKey(item.id) && System.currentTimeMillis() < until) {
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
