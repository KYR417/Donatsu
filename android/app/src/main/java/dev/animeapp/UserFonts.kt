package dev.animeapp

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.security.MessageDigest

/**
 * Fonts the user imported (settings: card font, popup font). The files are kept in the app's own
 * storage and reach every page, the dictionary popup included, at https://<player host>/userfonts/.
 */
class UserFonts(context: Context) {
    private val dir = File(context.filesDir, "fonts")
    private val prefs = context.getSharedPreferences("animeapp_fonts", Context.MODE_PRIVATE)

    /** [{name, url, file}] */
    @Synchronized
    fun list(): JSONArray = JSONArray(prefs.getString("fonts", "[]"))

    /** Keeps a font; one with the same name is replaced. The file is named after its content. */
    @Synchronized
    fun add(name: String, extension: String, bytes: ByteArray): JSONObject {
        require(extension in FORMATS) { "unsupported font file: $extension" }
        // It goes into CSS, inside quotes and in comma-separated lists.
        val safeName = name.replace(Regex("[\"'\\\\,;{}<>\\p{Cntrl}]"), " ").trim().replace(Regex("\\s+"), " ")
        require(safeName.isNotEmpty()) { "the font has no name" }
        val hash = MessageDigest.getInstance("SHA-1").digest(bytes).joinToString("") { "%02x".format(it) }.take(16)
        val fileName = "$hash.$extension"
        dir.mkdirs()
        File(dir, fileName).writeBytes(bytes)
        val font = JSONObject()
            .put("name", safeName)
            .put("file", fileName)
            .put("url", "https://${LocalAssetServer.PLAYER_HOST}$PATH$fileName")
        val others = entries().filter { it.getString("name") != safeName && it.getString("file") != fileName }
        save(others + font)
        return font
    }

    @Synchronized
    fun remove(name: String) = save(entries().filter { it.getString("name") != name })

    fun file(fileName: String): File? =
        File(dir, File(fileName).name).takeIf { it.isFile }

    /** Answers requests for the font files; null for any other address. */
    fun handle(url: Uri): WebResourceResponse? {
        if (url.host != LocalAssetServer.PLAYER_HOST) return null
        val name = url.path?.takeIf { it.startsWith(PATH) }?.removePrefix(PATH) ?: return null
        val file = file(name)
            ?: return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        val headers = mapOf("Access-Control-Allow-Origin" to "*")
        return WebResourceResponse("font/${file.extension}", null, 200, "OK", headers, file.inputStream())
    }

    private fun entries(): List<JSONObject> = list().let { all -> (0 until all.length()).map(all::getJSONObject) }

    private fun save(fonts: List<JSONObject>) {
        prefs.edit().putString("fonts", JSONArray(fonts).toString()).apply()
        val kept = fonts.map { it.getString("file") }.toSet()
        dir.listFiles()?.filter { it.name !in kept }?.forEach { it.delete() }
    }

    companion object {
        private const val PATH = "/userfonts/"

        /** File extension -> its name in CSS format(). */
        val FORMATS = mapOf("woff2" to "woff2", "woff" to "woff", "ttf" to "truetype", "otf" to "opentype")
    }
}
