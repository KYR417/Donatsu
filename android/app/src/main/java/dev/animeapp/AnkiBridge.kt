package dev.animeapp

import android.content.ContentResolver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.util.Base64
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

/**
 * Talks to AnkiDroid directly through its official content provider
 * (com.ichi2.anki.flashcards), so Yomitan can add cards without AnkiConnect.
 *
 * Yomitan's AnkiConnect client sends requests like `{"action": "addNote", "params": {...}}`
 * (see patches/yomitan-animeapp.patch). [handle] answers them the way AnkiConnect
 * (API version 6, request version 2) would: the raw result on success, or
 * `{"error": "..."}` on failure.
 *
 * Must be called on a background thread.
 */
class AnkiBridge(
    private val context: Context,
    /** Asks the user for AnkiDroid's database permission; blocks until answered. */
    private val requestPermission: () -> Boolean,
) {
    private val resolver: ContentResolver = context.contentResolver

    fun handle(requestJson: String): String = try {
        val request = JSONObject(requestJson)
        val result = invoke(request.getString("action"), request.optJSONObject("params") ?: JSONObject())
        when (val wrapped = JSONObject.wrap(result)) {
            null -> "null"
            // A bare string (e.g. the file name from storeMediaFile) must be sent as JSON text.
            is String -> JSONObject.quote(wrapped)
            else -> wrapped.toString()
        }
    } catch (e: Exception) {
        JSONObject().put("result", JSONObject.NULL).put("error", e.message ?: e.toString()).toString()
    }

    private fun invoke(action: String, params: JSONObject): Any? {
        when (action) {
            // These work even when AnkiDroid is missing.
            "version" -> { ensureReady(); return API_VERSION }
            "animeappStatus" -> return status()
            "apiReflect" -> return apiReflect(params)
        }
        ensureReady()
        return when (action) {
            "deckNames" -> JSONArray(decks().keys.toList())
            "modelNames" -> JSONArray(models().map { it.name })
            "modelFieldNames" -> JSONArray(modelByName(params.getString("modelName")).fields)
            "findNotes" -> JSONArray(findNotes(params.getString("query")))
            "findCards" -> JSONArray()
            "notesInfo" -> notesInfo(params.getJSONArray("notes"))
            "cardsInfo" -> JSONArray()
            "canAddNotes" -> mapArray(params.getJSONArray("notes")) { canAdd(it) == null }
            "canAddNotesWithErrorDetail" -> mapArray(params.getJSONArray("notes")) { note ->
                val error = canAdd(note)
                JSONObject().put("canAdd", error == null).put("error", error ?: JSONObject.NULL)
            }
            "addNote" -> addNote(params.getJSONObject("note"))
            "addNotes" -> mapArray(params.getJSONArray("notes")) { note ->
                try { addNote(note) } catch (_: Exception) { JSONObject.NULL }
            }
            "updateNoteFields" -> { updateNoteFields(params.getJSONObject("note")); JSONObject.NULL }
            "storeMediaFile" -> storeMediaFile(params.getString("filename"), params.getString("data"))
            "guiBrowse" -> { openAnkiDroid(); JSONArray() }
            "guiEditNote" -> { openAnkiDroid(); JSONObject.NULL }
            "suspend" -> false
            "sync" -> JSONObject.NULL
            "multi" -> multi(params.getJSONArray("actions"))
            "animeappSetup" -> setUpAnimeAppNoteType()
            "animeappSetCardFont" -> setCardFont(params)
            else -> throw IllegalArgumentException("unsupported action")
        }
    }

    // --- availability -----------------------------------------------------

    private fun isInstalled(): Boolean = try {
        context.packageManager.getPackageInfo(ANKI_PACKAGE, 0)
        true
    } catch (_: PackageManager.NameNotFoundException) {
        false
    }

    private fun hasPermission() =
        ContextCompat.checkSelfPermission(context, ANKI_PERMISSION) == PackageManager.PERMISSION_GRANTED

    private fun ensureReady() {
        if (!isInstalled()) throw IllegalStateException("AnkiDroid is not installed")
        if (!hasPermission() && !requestPermission()) {
            throw IllegalStateException("AnimeApp is not allowed to use AnkiDroid")
        }
    }

    private fun status() = JSONObject()
        .put("installed", isInstalled())
        .put("permission", hasPermission())

    private fun apiReflect(params: JSONObject): JSONObject {
        val wanted = params.optJSONArray("actions")
        val supported = SUPPORTED_ACTIONS.filter { action ->
            wanted == null || (0 until wanted.length()).any { wanted.optString(it) == action }
        }
        return JSONObject().put("scopes", JSONArray(listOf("actions"))).put("actions", JSONArray(supported))
    }

    // --- decks and note types ---------------------------------------------

    private data class Model(val id: Long, val name: String, val fields: List<String>)

    private fun decks(): Map<String, Long> {
        val result = linkedMapOf<String, Long>()
        resolver.query(DECKS_URI, arrayOf("deck_id", "deck_name"), null, null, null)?.use { c ->
            while (c.moveToNext()) result[c.getString(1)] = c.getLong(0)
        }
        return result
    }

    private fun deckId(name: String): Long =
        decks()[name] ?: run {
            val uri = resolver.insert(DECKS_URI, ContentValues().apply { put("deck_name", name) })
                ?: throw IllegalStateException("could not create deck \"$name\"")
            uri.lastPathSegment!!.toLong()
        }

    private fun models(): List<Model> {
        val result = mutableListOf<Model>()
        resolver.query(MODELS_URI, arrayOf("_id", "name", "field_names"), null, null, null)?.use { c ->
            while (c.moveToNext()) {
                result += Model(c.getLong(0), c.getString(1), splitFields(c.getString(2)))
            }
        }
        return result
    }

    private fun modelByName(name: String) =
        models().firstOrNull { it.name == name } ?: throw IllegalArgumentException("model was not found: $name")

    private fun modelById(id: Long, cache: MutableMap<Long, Model>) =
        cache.getOrPut(id) {
            models().firstOrNull { it.id == id } ?: Model(id, "", emptyList())
        }

    /** Creates the "AnimeApp" deck and the "AnimeApp Japanese" note type if they are missing. */
    private fun setUpAnimeAppNoteType(): JSONObject {
        deckId(DEFAULT_DECK)
        val model = models().firstOrNull { it.name == DEFAULT_MODEL } ?: run {
            val values = ContentValues().apply {
                put("name", DEFAULT_MODEL)
                put("field_names", DEFAULT_FIELDS.joinToString(FIELD_SEPARATOR))
                put("num_cards", 1)
                put("css", cardCss())
                put("sort_field_index", 0)
            }
            val modelUri = resolver.insert(MODELS_URI, values)
                ?: throw IllegalStateException("could not create the note type")
            val template = ContentValues().apply {
                put("name", "Recognition")
                put("question_format", CARD_FRONT)
                put("answer_format", CARD_BACK)
            }
            resolver.update(Uri.withAppendedPath(modelUri, "templates/0"), template, null, null)
            modelByName(DEFAULT_MODEL)
        }
        val modelUri = Uri.withAppendedPath(MODELS_URI, model.id.toString())
        // Keep the card style of an older AnimeApp note type up to date.
        runCatching {
            val css = ContentValues().apply { put("css", cardCss()) }
            resolver.update(modelUri, css, null, null)
        }
        // Older AnimeApp note types have no Picture field: add it and show it on the card.
        if ("Picture" !in model.fields) {
            runCatching {
                resolver.insert(Uri.withAppendedPath(modelUri, "fields"), ContentValues().apply { put("field_name", "Picture") })
                val template = ContentValues().apply { put("answer_format", CARD_BACK) }
                resolver.update(Uri.withAppendedPath(modelUri, "templates/0"), template, null, null)
            }.onFailure { Log.w("AnkiBridge", "could not add the Picture field", it) }
        }
        val fields = models().firstOrNull { it.id == model.id }?.fields ?: model.fields
        return JSONObject()
            .put("deck", DEFAULT_DECK)
            .put("model", model.name)
            .put("fields", JSONArray(fields))
    }

    // --- notes --------------------------------------------------------------

    private fun findNotes(query: String): List<Long> {
        val ids = mutableListOf<Long>()
        resolver.query(NOTES_URI, arrayOf("_id"), query, null, null)?.use { c ->
            while (c.moveToNext()) ids += c.getLong(0)
        }
        return ids
    }

    private fun notesInfo(noteIds: JSONArray): JSONArray {
        val cache = mutableMapOf<Long, Model>()
        val result = JSONArray()
        for (i in 0 until noteIds.length()) {
            val noteId = noteIds.getLong(i)
            val uri = Uri.withAppendedPath(NOTES_URI, noteId.toString())
            val info = resolver.query(uri, arrayOf("_id", "mid", "flds", "tags"), null, null, null)?.use { c ->
                if (!c.moveToFirst()) return@use null
                val model = modelById(c.getLong(1), cache)
                val values = splitFields(c.getString(2))
                val fields = JSONObject()
                model.fields.forEachIndexed { order, name ->
                    fields.put(name, JSONObject().put("value", values.getOrElse(order) { "" }).put("order", order))
                }
                val tags = c.getString(3).trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
                JSONObject()
                    .put("noteId", noteId)
                    .put("modelName", model.name)
                    .put("tags", JSONArray(tags))
                    .put("fields", fields)
                    .put("cards", JSONArray())
            }
            result.put(info ?: JSONObject())
        }
        return result
    }

    /** Returns null if the note can be added, otherwise the reason. */
    private fun canAdd(note: JSONObject): String? {
        val model = models().firstOrNull { it.name == note.optString("modelName") }
            ?: return "model was not found: ${note.optString("modelName")}"
        val fields = orderedFieldValues(model, note.getJSONObject("fields"))
        if (fields.first().isBlank()) return "cannot create note because it is empty"
        val allowDuplicate = note.optJSONObject("options")?.optBoolean("allowDuplicate", false) ?: false
        if (!allowDuplicate && isDuplicate(model, fields.first())) {
            return "cannot create note because it is a duplicate"
        }
        return null
    }

    private fun addNote(note: JSONObject): Long {
        canAdd(note)?.let { throw IllegalStateException(it) }
        val model = modelByName(note.getString("modelName"))
        val deckId = deckId(note.getString("deckName"))
        val fields = orderedFieldValues(model, note.getJSONObject("fields"))
        val tags = note.optJSONArray("tags")?.let { arr -> (0 until arr.length()).map { arr.getString(it) } }.orEmpty()

        val values = ContentValues().apply {
            put("mid", model.id)
            put("flds", fields.joinToString(FIELD_SEPARATOR))
            put("tags", tags.joinToString(" ") { it.replace(' ', '_') })
        }
        val noteUri = resolver.insert(NOTES_URI, values) ?: throw IllegalStateException("AnkiDroid did not add the note")

        // New cards go to the note type's deck; move them to the chosen deck.
        val cardsUri = Uri.withAppendedPath(noteUri, "cards")
        resolver.query(cardsUri, arrayOf("ord"), null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val cardValues = ContentValues().apply { put("deck_id", deckId) }
                resolver.update(Uri.withAppendedPath(cardsUri, c.getString(0)), cardValues, null, null)
            }
        }
        return noteUri.lastPathSegment!!.toLong()
    }

    private fun updateNoteFields(note: JSONObject) {
        val noteId = note.getLong("id")
        val uri = Uri.withAppendedPath(NOTES_URI, noteId.toString())
        val (modelId, current) = resolver.query(uri, arrayOf("mid", "flds"), null, null, null)?.use { c ->
            if (!c.moveToFirst()) null else c.getLong(0) to splitFields(c.getString(1)).toMutableList()
        } ?: throw IllegalArgumentException("note was not found: $noteId")
        val model = modelById(modelId, mutableMapOf())
        val updates = note.getJSONObject("fields")
        model.fields.forEachIndexed { i, name ->
            if (updates.has(name)) {
                while (current.size <= i) current += ""
                current[i] = updates.getString(name)
            }
        }
        resolver.update(uri, ContentValues().apply { put("flds", current.joinToString(FIELD_SEPARATOR)) }, null, null)
    }

    private fun orderedFieldValues(model: Model, fields: JSONObject): List<String> =
        model.fields.map { fields.optString(it, "") }.ifEmpty { listOf("") }

    /** Same duplicate rule as Anki: same note type and same first field (checksum). */
    private fun isDuplicate(model: Model, firstField: String): Boolean {
        val checksum = fieldChecksum(firstField)
        val selection = "csum=$checksum and mid=${model.id}"
        resolver.query(NOTES_V2_URI, arrayOf("_id", "flds"), selection, null, null)?.use { c ->
            val stripped = stripHtml(firstField)
            while (c.moveToNext()) {
                if (stripHtml(splitFields(c.getString(1)).firstOrNull().orEmpty()) == stripped) return true
            }
        }
        return false
    }

    // --- media --------------------------------------------------------------

    private fun storeMediaFile(fileName: String, base64: String): String {
        val dir = File(context.cacheDir, "anki-media").apply { mkdirs() }
        val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_")
        val file = File(dir, safeName)
        file.writeBytes(Base64.decode(base64, Base64.DEFAULT))
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        context.grantUriPermission(ANKI_PACKAGE, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try {
            val values = ContentValues().apply {
                put("file_uri", uri.toString())
                put("preferred_name", safeName.substringBeforeLast('.'))
            }
            val result = resolver.insert(MEDIA_URI, values)
                ?: throw IllegalStateException("AnkiDroid did not store the media file")
            return File(result.path ?: safeName).name
        } finally {
            context.revokeUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            file.delete()
        }
    }

    // --- card font -----------------------------------------------------------

    private val prefs by lazy { context.getSharedPreferences("animeapp_anki", Context.MODE_PRIVATE) }

    /** Our card style plus the chosen card font (if any). */
    private fun cardCss(): String {
        val fontCss = prefs.getString(PREF_CARD_FONT_CSS, "").orEmpty()
        return if (fontCss.isEmpty()) CARD_CSS else "$CARD_CSS\n$fontCss"
    }

    /**
     * Uses a font from the app on AnimeApp cards. The font files are stored once in AnkiDroid's
     * media (names starting with "_" so Anki's "Check media" keeps them; they sync along).
     * params: name, generic, faces: [{key, weight, data?}]. An empty name goes back to the
     * default font. Returns {missing: [keys]} when some files must be sent with their data.
     */
    private fun setCardFont(params: JSONObject): JSONObject {
        val name = params.optString("name")
        val css = StringBuilder()
        if (name.isNotEmpty()) {
            val generic = params.optString("generic", "sans-serif")
            val faces = params.optJSONArray("faces") ?: JSONArray()
            val missing = JSONArray()
            for (i in 0 until faces.length()) {
                val face = faces.getJSONObject(i)
                val key = face.getString("key").replace(Regex("[^A-Za-z0-9_-]"), "_")
                val prefKey = PREF_FONT_FILE + key
                var stored = prefs.getString(prefKey, null)
                if (face.has("data")) {
                    stored = storeMediaFile("_animeapp_font_$key.woff2", face.getString("data"))
                    prefs.edit().putString(prefKey, stored).apply()
                }
                if (stored == null) {
                    missing.put(face.getString("key"))
                    continue
                }
                val weight = face.getString("weight")
                css.append("@font-face { font-family: '$name'; font-weight: $weight; ")
                    .append("src: url('$stored') format('woff2'); }\n")
            }
            if (missing.length() > 0) return JSONObject().put("missing", missing)
            css.append(".card { font-family: '$name', $generic; }")
        }
        prefs.edit().putString(PREF_CARD_FONT_CSS, css.toString()).apply()
        models().firstOrNull { it.name == DEFAULT_MODEL }?.let { model ->
            val values = ContentValues().apply { put("css", cardCss()) }
            resolver.update(Uri.withAppendedPath(MODELS_URI, model.id.toString()), values, null, null)
        }
        return JSONObject().put("missing", JSONArray())
    }

    // --- misc ---------------------------------------------------------------

    private fun multi(actions: JSONArray): JSONArray = mapArray(actions) { item ->
        try {
            invoke(item.getString("action"), item.optJSONObject("params") ?: JSONObject()) ?: JSONObject.NULL
        } catch (e: Exception) {
            JSONObject().put("result", JSONObject.NULL).put("error", e.message ?: e.toString())
        }
    }

    private fun openAnkiDroid() {
        val intent = context.packageManager.getLaunchIntentForPackage(ANKI_PACKAGE) ?: return
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    private inline fun mapArray(array: JSONArray, transform: (JSONObject) -> Any?): JSONArray {
        val out = JSONArray()
        for (i in 0 until array.length()) out.put(transform(array.getJSONObject(i)) ?: JSONObject.NULL)
        return out
    }

    private fun splitFields(joined: String?): List<String> = joined?.split(FIELD_SEPARATOR) ?: emptyList()

    private fun stripHtml(html: String): String =
        html.replace(Regex("(?i)<img[^>]+src=[\"']?([^\"'>]+)[\"']?[^>]*>"), " $1 ")
            .replace(Regex("(?s)<.*?>"), "")
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .trim()

    private fun fieldChecksum(text: String): Long {
        val digest = MessageDigest.getInstance("SHA-1").digest(stripHtml(text).toByteArray(Charsets.UTF_8))
        val hex = digest.joinToString("") { "%02x".format(it) }
        return hex.substring(0, 8).toLong(16)
    }

    companion object {
        const val ANKI_PACKAGE = "com.ichi2.anki"
        const val ANKI_PERMISSION = "com.ichi2.anki.permission.READ_WRITE_DATABASE"
        private const val AUTHORITY = "com.ichi2.anki.flashcards"
        private val NOTES_URI: Uri = Uri.parse("content://$AUTHORITY/notes")
        private val NOTES_V2_URI: Uri = Uri.parse("content://$AUTHORITY/notes_v2")
        private val MODELS_URI: Uri = Uri.parse("content://$AUTHORITY/models")
        private val DECKS_URI: Uri = Uri.parse("content://$AUTHORITY/decks")
        private val MEDIA_URI: Uri = Uri.parse("content://$AUTHORITY/media")
        private const val FIELD_SEPARATOR = "\u001f"
        private const val API_VERSION = 6

        private val SUPPORTED_ACTIONS = listOf(
            "version", "deckNames", "modelNames", "modelFieldNames", "findNotes", "findCards",
            "notesInfo", "cardsInfo", "canAddNotes", "canAddNotesWithErrorDetail", "addNote",
            "addNotes", "updateNoteFields", "storeMediaFile", "guiBrowse", "guiEditNote",
            "multi", "apiReflect",
        )

        // The ready-made note type created by "animeappSetup".
        private const val PREF_CARD_FONT_CSS = "card_font_css"
        private const val PREF_FONT_FILE = "font_file_"
        const val DEFAULT_DECK = "AnimeApp"
        const val DEFAULT_MODEL = "AnimeApp Japanese"
        private val DEFAULT_FIELDS = listOf("Word", "Reading", "Furigana", "Meaning", "Sentence", "Picture", "Audio")
        private const val CARD_FRONT = "<div class=\"word\">{{Word}}</div>"
        private const val CARD_BACK =
            "{{#Furigana}}<div class=\"word\">{{furigana:Furigana}}</div>{{/Furigana}}\n" +
            "{{^Furigana}}<div class=\"word\">{{Word}}</div><div class=\"reading\">{{Reading}}</div>{{/Furigana}}\n" +
            "<hr id=\"answer\">\n" +
            "<div class=\"meaning\">{{Meaning}}</div>\n" +
            "{{#Sentence}}<div class=\"sentence\">{{Sentence}}</div>{{/Sentence}}\n" +
            // Picture: a still from the video (cards made in the Player).
            "{{#Picture}}<div class=\"picture\">{{Picture}}</div>{{/Picture}}\n" +
            "{{Audio}}"
        private const val CARD_CSS = ".card { font-family: sans-serif; font-size: 20px; text-align: center; " +
            "color: black; background-color: white; }\n" +
            ".word { font-size: 42px; margin: 12px 0; }\n" +
            ".reading { font-size: 22px; color: #555; }\n" +
            ".meaning { text-align: left; margin-top: 12px; }\n" +
            ".sentence { text-align: left; margin-top: 16px; color: #444; font-size: 18px; }\n" +
            ".nightMode .reading, .nightMode .sentence { color: #bbb; }\n" +
            ".picture { margin-top: 16px; }\n" +
            ".picture img { max-width: 100%; height: auto; border-radius: 6px; }\n" +
            // Dictionary entries repeat the word at the top and end with long lists of related
            // words (e.g. 明鏡国語辞典). The card already shows the word, so keep only the meaning.
            ".meaning [data-sc-class~=\"head\"], .meaning [data-sc-class~=\"ruigo-items\"] { display: none; }\n" +
            ".meaning ol { padding-left: 1.2em; }\n" +
            // "Gaiji" are dictionary symbols drawn as small pictures (e.g. the 注意 mark): one letter big.
            ".meaning [data-sc-class~=\"gaiji\"] > a > span { font-size: inherit !important; " +
            "width: 1.1em !important; vertical-align: -0.15em !important; }"
    }
}
