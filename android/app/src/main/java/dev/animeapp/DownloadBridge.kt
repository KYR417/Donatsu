package dev.animeapp

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import android.widget.Toast
import java.io.OutputStream

/**
 * Receives files from downloads.js (ttsu exports/backups) and saves them to
 * Download/AnimeApp using MediaStore, so no storage permission is needed.
 *
 * Methods marked @JavascriptInterface are called from the WebView's JavaScript
 * on a background thread, one at a time.
 */
class DownloadBridge(private val context: Context, private val language: AppLanguage) {

    companion object {
        const val JS_NAME = "AnimeAppBridge"
        private const val TAG = "DownloadBridge"
        private const val FOLDER = "AnimeApp"
    }

    private class OpenFile(val uri: Uri, val name: String, val stream: OutputStream)

    private val openFiles = mutableMapOf<Int, OpenFile>()
    private var nextId = 1
    private val mainThread = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun beginDownload(fileName: String, mimeType: String): Int {
        val name = sanitize(fileName)
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, mimeType)
            put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/$FOLDER")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        return try {
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: error("Could not create file")
            val stream = resolver.openOutputStream(uri) ?: error("Could not open file")
            val id = nextId++
            openFiles[id] = OpenFile(uri, name, stream)
            id
        } catch (e: Exception) {
            fail("beginDownload", e)
            -1
        }
    }

    @JavascriptInterface
    fun appendChunk(id: Int, base64: String): Boolean {
        val file = openFiles[id] ?: return false
        return try {
            file.stream.write(Base64.decode(base64, Base64.DEFAULT))
            true
        } catch (e: Exception) {
            cancelDownload(id, e.toString())
            false
        }
    }

    @JavascriptInterface
    fun finishDownload(id: Int) {
        val file = openFiles.remove(id) ?: return
        try {
            file.stream.close()
            val values = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
            context.contentResolver.update(file.uri, values, null, null)
            toast(language.pick("Tersimpan", "Saved", "保存しました") + ": Download/$FOLDER/${file.name}")
        } catch (e: Exception) {
            context.contentResolver.delete(file.uri, null, null)
            fail("finishDownload", e)
        }
    }

    @JavascriptInterface
    fun cancelDownload(id: Int, reason: String) {
        val file = openFiles.remove(id) ?: return
        runCatching { file.stream.close() }
        runCatching { context.contentResolver.delete(file.uri, null, null) }
        Log.w(TAG, "Download cancelled: $reason")
        toast(language.pick("Gagal menyimpan file", "Could not save the file", "ファイルを保存できませんでした"))
    }

    @JavascriptInterface
    fun reportError(message: String) {
        Log.w(TAG, "Download error: $message")
        toast(language.pick("Gagal menyimpan file", "Could not save the file", "ファイルを保存できませんでした"))
    }

    private fun sanitize(fileName: String): String {
        val cleaned = fileName.substringAfterLast('/').replace(Regex("""[\\:*?"<>|]"""), "_").trim()
        return cleaned.ifEmpty { "download" }
    }

    private fun fail(where: String, e: Exception) {
        Log.e(TAG, "$where failed", e)
        toast(language.pick("Gagal menyimpan file", "Could not save the file", "ファイルを保存できませんでした"))
    }

    private fun toast(text: String) {
        mainThread.post { Toast.makeText(context, text, Toast.LENGTH_LONG).show() }
    }
}
