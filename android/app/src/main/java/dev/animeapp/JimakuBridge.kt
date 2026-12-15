package dev.animeapp

import android.content.Context
import android.net.Uri
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Japanese subtitles from jimaku.cc, for the Player (assets/player/jimaku.js) and its settings page.
 *
 * Jimaku wants the user's own API key. It stays on this side: a page can save, test or delete it,
 * but never read it back, and it is only ever sent to jimaku.cc. It is left out of Android's
 * backups (res/xml/backup_rules.xml).
 *
 * Every question has a number chosen by the page; the answer comes back through
 * `animeAppJimaku(number, {status, body | data})`, where status 0 means "no connection".
 */
class JimakuBridge(context: Context, private val runScript: (String) -> Unit) {

    companion object {
        const val JS_NAME = "AnimeAppJimaku"
        private const val TAG = "JimakuBridge"
        private const val HOST = "jimaku.cc"
        private const val KEY = "api_key"
        private const val USER_AGENT = "AndroidSubtitleClient/1.0"
        private const val TIMEOUT_MS = 20_000
        private const val MAX_BYTES = 10 * 1024 * 1024
        private const val MAX_REDIRECTS = 4

        /** One at a time, for both pages: Jimaku allows only some 25 questions in a row. */
        private val worker = Executors.newSingleThreadExecutor()
    }

    private class Answer(val status: Int, val bytes: ByteArray = ByteArray(0))

    private val prefs = context.getSharedPreferences("jimaku", Context.MODE_PRIVATE)

    @JavascriptInterface
    fun hasKey(): Boolean = !prefs.getString(KEY, null).isNullOrEmpty()

    @JavascriptInterface
    fun removeKey() = prefs.edit().remove(KEY).apply()

    /** Asks Jimaku whether the key works, and keeps it only then. */
    @JavascriptInterface
    fun saveKey(request: Int, key: String) {
        val clean = key.trim()
        // Anything else can't be part of a request header.
        if (clean.isEmpty() || clean.any { it !in '!'..'~' }) return reply(request, Answer(401))
        val address = api("search").appendQueryParameter("anilist_id", "1").build()
        ask(request, address, clean) { answer ->
            if (answer.status == 200) prefs.edit().putString(KEY, clean).apply()
        }
    }

    /** By AniList number (more than 0), else by title. */
    @JavascriptInterface
    fun search(request: Int, anilistId: Int, query: String) {
        val address = api("search")
        if (anilistId > 0) address.appendQueryParameter("anilist_id", "$anilistId")
        else address.appendQueryParameter("query", query)
        ask(request, address.build())
    }

    /** `episode` less than 0: all files. */
    @JavascriptInterface
    fun files(request: Int, entry: Int, episode: Int) {
        val address = api("$entry").appendPath("files")
        if (episode >= 0) address.appendQueryParameter("episode", "$episode")
        ask(request, address.build())
    }

    @JavascriptInterface
    fun download(request: Int, url: String) {
        val address = Uri.parse(url)
        if (address.scheme != "https" || address.host != HOST) return reply(request, Answer(400))
        ask(request, address, binary = true)
    }

    private fun api(path: String): Uri.Builder =
        Uri.Builder().scheme("https").authority(HOST).appendPath("api").appendPath("entries").appendPath(path)

    private fun ask(
        request: Int,
        address: Uri,
        key: String = prefs.getString(KEY, null).orEmpty(),
        binary: Boolean = false,
        then: (Answer) -> Unit = {},
    ) = worker.execute {
        val answer = try {
            fetch(address.toString(), key)
        } catch (e: IOException) {
            Log.w(TAG, "No answer from Jimaku: ${e.javaClass.simpleName}")
            Answer(0)
        }
        then(answer)
        reply(request, answer, binary)
    }

    /** Redirects are followed by hand, so the key never goes along to another site. */
    private fun fetch(address: String, key: String): Answer {
        var url = URL(address)
        repeat(MAX_REDIRECTS) {
            val connection = url.openConnection() as HttpURLConnection
            try {
                connection.instanceFollowRedirects = false
                connection.connectTimeout = TIMEOUT_MS
                connection.readTimeout = TIMEOUT_MS
                connection.setRequestProperty("User-Agent", USER_AGENT)
                if (url.host == HOST && key.isNotEmpty()) connection.setRequestProperty("Authorization", key)
                val status = connection.responseCode
                val next = connection.getHeaderField("Location")
                if (status in 300..399 && next != null) {
                    url = URL(url, next)
                    if (url.protocol != "https") throw IOException("Not a safe address")
                } else {
                    val stream = if (status in 200..299) connection.inputStream else connection.errorStream
                    return Answer(status, stream?.use(::readLimited) ?: ByteArray(0))
                }
            } finally {
                connection.disconnect()
            }
        }
        throw IOException("Too many redirects")
    }

    private fun readLimited(stream: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        while (true) {
            val count = stream.read(buffer)
            if (count < 0) return out.toByteArray()
            out.write(buffer, 0, count)
            if (out.size() > MAX_BYTES) throw IOException("Too big for a subtitle")
        }
    }

    private fun reply(request: Int, answer: Answer, binary: Boolean = false) {
        val json = JSONObject().put("status", answer.status)
        if (binary && answer.status == 200) json.put("data", Base64.encodeToString(answer.bytes, Base64.NO_WRAP))
        else json.put("body", answer.bytes.toString(Charsets.UTF_8))
        runScript("window.animeAppJimaku && animeAppJimaku($request, $json)")
    }
}
