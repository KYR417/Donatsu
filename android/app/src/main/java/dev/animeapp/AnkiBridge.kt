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
import java.time.LocalDate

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
    private val userFonts: UserFonts,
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
            "animeappHome" -> return homeFacts()
            "apiReflect" -> return apiReflect(params)
            "animeappFonts" -> return userFonts.list()
            "animeappFontAdd" -> return userFonts.add(
                params.getString("name"),
                params.getString("extension"),
                Base64.decode(params.getString("data"), Base64.DEFAULT),
            )
            "animeappFontRemove" -> { userFonts.remove(params.getString("name")); return JSONObject.NULL }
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
            "animeappRenameModel" -> JSONObject().put("model", renameOurModel(params.getString("name")))
            "animeappSetDeck" -> { setChosenDeck(params.optString("deck")); JSONObject.NULL }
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
            throw IllegalStateException("Donatsu is not allowed to use AnkiDroid")
        }
    }

    private fun status() = JSONObject()
        .put("installed", isInstalled())
        .put("permission", hasPermission())
        .put("deck", prefs.getString(PREF_DECK, "").orEmpty())
        .put("modelNames", JSONArray(ourModelNames()))

    /** For the Home tab: cards waiting today and cards made per day. Never asks for permission. */
    private fun homeFacts(): JSONObject {
        val facts = JSONObject()
            .put("ready", isInstalled() && hasPermission())
            .put("made", JSONObject(prefs.getString(PREF_MADE, null) ?: "{}"))
        if (!facts.getBoolean("ready")) return facts
        // One deck and its subdecks, or every top deck (their counts include the subdecks').
        val chosen = chosenDeck()
        var review = 0
        var fresh = 0
        resolver.query(DECKS_URI, arrayOf("deck_name", "deck_count"), null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val name = c.getString(0)
                if (if (chosen != null) name != chosen else "::" in name) continue
                val counts = JSONArray(c.getString(1)) // [learning, review, new]
                review += counts.optInt(0) + counts.optInt(1)
                fresh += counts.optInt(2)
            }
        }
        return facts.put("review", review).put("fresh", fresh)
    }

    /** Counts a new card for the Home tab; keeps the last two weeks. */
    private fun countMade() {
        val today = LocalDate.now()
        val made = JSONObject(prefs.getString(PREF_MADE, null) ?: "{}")
        made.put(today.toString(), made.optInt(today.toString()) + 1)
        val oldest = today.minusDays(14).toString()
        for (day in made.keys().asSequence().toList()) if (day < oldest) made.remove(day)
        prefs.edit().putString(PREF_MADE, made.toString()).apply()
    }

    // --- the chosen deck ------------------------------------------------------
    //
    // One deck for every card the app makes (dictionary "+" in the Reader and the Player,
    // and the Player's "Tambang"). It is kept here, not in Yomitan's options: each page has
    // its own Yomitan with its own copy of the options, so a deck chosen on one page did not
    // reach the others (and an older copy could even write the old deck back).

    private fun setChosenDeck(name: String) {
        prefs.edit().putString(PREF_DECK, name.trim()).apply()
    }

    /** The deck chosen in the settings, if it still exists in AnkiDroid. */
    private fun chosenDeck(): String? {
        val name = prefs.getString(PREF_DECK, "").orEmpty()
        return name.takeIf { it.isNotEmpty() && it in decks() }
    }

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

    private fun findModel(name: String): Model? =
        models().firstOrNull { it.name == name }
            // Each page's Yomitan remembers the name our note type had when it was chosen.
            ?: if (name in ourModelNames()) ourModel() else null

    private fun modelByName(name: String) =
        findModel(name) ?: throw IllegalArgumentException("model was not found: $name")

    private fun modelById(id: Long, cache: MutableMap<Long, Model>) =
        cache.getOrPut(id) {
            models().firstOrNull { it.id == id } ?: Model(id, "", emptyList())
        }

    // --- our own note type ----------------------------------------------------
    //
    // Found by its id, so that it may be renamed (in the settings, or in AnkiDroid itself).

    private fun ourModelNames(): Set<String> =
        setOf(DEFAULT_MODEL, LEGACY_MODEL) + prefs.getStringSet(PREF_MODEL_NAMES, emptySet()).orEmpty()

    private fun ourModel(): Model? {
        val all = models()
        val id = prefs.getLong(PREF_MODEL_ID, 0)
        val model = all.firstOrNull { it.id == id }
            ?: ourModelNames().firstNotNullOfOrNull { name -> all.firstOrNull { it.name == name } }
            ?: return null
        remember(model)
        // It was called "AnimeApp Japanese" before the app was called Donatsu.
        if (model.name == LEGACY_MODEL && all.none { it.name == DEFAULT_MODEL }) {
            runCatching { return rename(model, DEFAULT_MODEL) }
                .onFailure { Log.w("AnkiBridge", "could not rename the note type", it) }
        }
        return model
    }

    private fun remember(model: Model) {
        val names = prefs.getStringSet(PREF_MODEL_NAMES, emptySet()).orEmpty()
        if (prefs.getLong(PREF_MODEL_ID, 0) == model.id && model.name in names) return
        prefs.edit().putLong(PREF_MODEL_ID, model.id).putStringSet(PREF_MODEL_NAMES, names + model.name).apply()
    }

    /** AnkiDroid keeps the cards: only the name changes. */
    private fun rename(model: Model, name: String): Model {
        val uri = Uri.withAppendedPath(MODELS_URI, model.id.toString())
        resolver.update(uri, ContentValues().apply { put("name", name) }, null, null)
        val renamed = models().first { it.id == model.id }
        check(renamed.name == name) { "AnkiDroid did not rename the note type" }
        remember(renamed)
        return renamed
    }

    private fun renameOurModel(name: String): String {
        val model = ourModel() ?: throw IllegalStateException("the note type was not found")
        val wanted = name.trim()
        require(wanted.isNotEmpty()) { "the name is empty" }
        if (wanted == model.name) return wanted
        require(models().none { it.name == wanted }) { "Nama ini sudah dipakai jenis kartu lain" }
        return rename(model, wanted).name
    }

    /** The deck for cards when none was chosen: the one from before the app was called Donatsu, if any. */
    private fun defaultDeck(): String = if (LEGACY_DECK in decks()) LEGACY_DECK else DEFAULT_DECK

    /** Creates the deck and our note type if they are missing. */
    private fun setUpAnimeAppNoteType(): JSONObject {
        val deck = chosenDeck() ?: defaultDeck()
        deckId(deck)
        val model = ourModel() ?: run {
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
            models().first { it.name == DEFAULT_MODEL }.also(::remember)
        }
        val modelUri = Uri.withAppendedPath(MODELS_URI, model.id.toString())
        // Older AnimeApp note types miss some fields: add them (at the end, the API cannot reorder).
        for (name in DEFAULT_FIELDS - model.fields.toSet()) {
            runCatching {
                resolver.insert(Uri.withAppendedPath(modelUri, "fields"), ContentValues().apply { put("field_name", name) })
            }.onFailure { Log.w("AnkiBridge", "could not add the $name field", it) }
        }
        // Keep the card look of an older AnimeApp note type up to date.
        runCatching {
            resolver.update(modelUri, ContentValues().apply { put("css", cardCss()) }, null, null)
            val template = ContentValues().apply {
                put("question_format", CARD_FRONT)
                put("answer_format", CARD_BACK)
            }
            resolver.update(Uri.withAppendedPath(modelUri, "templates/0"), template, null, null)
        }.onFailure { Log.w("AnkiBridge", "could not update the card look", it) }
        val fields = models().firstOrNull { it.id == model.id }?.fields ?: model.fields
        return JSONObject()
            .put("deck", deck)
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
        val model = findModel(note.optString("modelName"))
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
        val deckId = deckId(chosenDeck() ?: note.optString("deckName").ifEmpty { defaultDeck() })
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
        countMade()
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

    private fun storeMediaFile(fileName: String, base64: String): String =
        storeMediaFile(fileName, Base64.decode(base64, Base64.DEFAULT))

    private fun storeMediaFile(fileName: String, bytes: ByteArray): String {
        val dir = File(context.cacheDir, "anki-media").apply { mkdirs() }
        val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_")
        val file = File(dir, safeName)
        file.writeBytes(bytes)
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
     * params: name, generic, faces: [{key, weight, data?, file?}]; file: one of the user's own
     * fonts (UserFonts). An empty name goes back to the default font. Returns {missing: [keys]} when some files must be sent with their data.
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
                val own = face.optString("file").takeIf { it.isNotEmpty() }?.let(userFonts::file)
                if (own != null && stored == null) {
                    stored = storeMediaFile("_animeapp_font_$key.${own.extension}", own.readBytes())
                    prefs.edit().putString(prefKey, stored).apply()
                } else if (face.has("data")) {
                    stored = storeMediaFile("_animeapp_font_$key.woff2", face.getString("data"))
                    prefs.edit().putString(prefKey, stored).apply()
                }
                if (stored == null) {
                    missing.put(face.getString("key"))
                    continue
                }
                val weight = face.getString("weight")
                val format = UserFonts.FORMATS[own?.extension] ?: "woff2"
                css.append("@font-face { font-family: '$name'; font-weight: $weight; ")
                    .append("src: url('$stored') format('$format'); }\n")
            }
            if (missing.length() > 0) return JSONObject().put("missing", missing)
            // Everything on the card, the meaning too.
            css.append(".card, .card .pitch, .card .definition, .card .extra { font-family: '$name', $generic; }")
        }
        prefs.edit().putString(PREF_CARD_FONT_CSS, css.toString()).apply()
        ourModel()?.let { model ->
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
        private const val PREF_DECK = "deck"
        private const val PREF_MADE = "made"
        private const val PREF_FONT_FILE = "font_file_"
        private const val PREF_MODEL_ID = "model_id"
        private const val PREF_MODEL_NAMES = "model_names"
        private const val DEFAULT_DECK = "Donatsu"
        private const val LEGACY_DECK = "AnimeApp"
        private const val DEFAULT_MODEL = "Donatsu"
        private const val LEGACY_MODEL = "AnimeApp Japanese"
        // Fields: Audio is the sentence's sound and Picture a still from the video (both from the
        // Player). IsSentenceCard is filled in for the Player's sentence cards.
        private val DEFAULT_FIELDS = listOf(
            "Word", "Reading", "Furigana", "Meaning", "Sentence", "Picture", "Audio",
            "PitchAccent", "PitchGraph", "WordAudio", "ExtraDefinitions", "ExtraInfo", "IsSentenceCard",
        )

        // The card look follows JP Mining Note: the word (or sentence) alone on the front; on the
        // back a box with reading, pitch accent and sound (with the scene picture beside it), the
        // sentence with the word highlighted, the main definition, and folded extras.
        private val CARD_FRONT = """
            {{#IsSentenceCard}}<div class="front sentence-front">{{Sentence}}</div>{{/IsSentenceCard}}
            {{^IsSentenceCard}}<div class="front">{{Word}}</div>{{/IsSentenceCard}}
        """.trimIndent()

        private val CARD_BACK = """
            {{FrontSide}}
            <hr class="answer-line">
            <div class="info">
              <div class="box word-box">
                {{^IsSentenceCard}}
                  {{#Furigana}}<div class="word">{{furigana:Furigana}}</div>{{/Furigana}}
                  {{^Furigana}}<div class="reading">{{Reading}}</div><div class="word">{{Word}}</div>{{/Furigana}}
                {{/IsSentenceCard}}
                {{#PitchAccent}}<div class="pitch">{{PitchAccent}}</div>{{/PitchAccent}}
                {{#PitchGraph}}<div class="pitch-graph">{{PitchGraph}}</div>{{/PitchGraph}}
                <div class="sounds">{{WordAudio}}{{Audio}}</div>
              </div>
              {{#Picture}}<div class="box picture">{{Picture}}</div>{{/Picture}}
            </div>
            {{^IsSentenceCard}}{{#Sentence}}<div class="sentence">{{Sentence}}</div>{{/Sentence}}{{/IsSentenceCard}}
            {{#Meaning}}<div class="definition">{{Meaning}}</div>{{/Meaning}}
            {{#ExtraDefinitions}}<details class="extra extra-definitions"><summary>Extra Definitions</summary><div class="extra-body">{{ExtraDefinitions}}</div></details>{{/ExtraDefinitions}}
            {{#ExtraInfo}}<details class="extra"><summary>Extra Info</summary><div class="extra-body">{{ExtraInfo}}</div></details>{{/ExtraInfo}}
        """.trimIndent()

        private val CARD_CSS = """
            .card { font-family: "Noto Serif CJK JP", "Noto Serif JP", "Hiragino Mincho ProN", "Yu Mincho", serif;
              font-size: 20px; text-align: center; color: #1f2937; background-color: #f5f5f5;
              margin: 0; padding: 0 12px 24px; line-height: 1.5; }
            .card.nightMode, .card.night_mode, .night_mode .card { color: #f2f2f2; background-color: #2c2c2c; }
            .front { font-size: 64px; line-height: 1.25; padding: 16px 0 8px; }
            .front.sentence-front { font-size: 30px; line-height: 1.6; }
            .front b { font-weight: inherit; }
            hr.answer-line { border: 0; border-top: 1px solid currentColor; opacity: .85; margin: 0 -12px 16px; }
            .info { display: flex; justify-content: center; align-items: stretch; gap: 16px; flex-wrap: wrap;
              max-width: 900px; margin: 0 auto; }
            .box { flex: 1 1 280px; max-width: 440px; border-radius: 6px; padding: 12px;
              background: #e9e9e9; box-shadow: 0 1px 6px rgba(0,0,0,.25); }
            .nightMode .box, .night_mode .box { background: #262626; }
            .info .box:only-child { max-width: 860px; }
            .word { font-size: 44px; line-height: 1.3; }
            .word ruby rt, .reading { font-size: 22px; }
            .pitch { font-family: sans-serif; font-size: 20px; margin-top: 8px; }
            .pitch ol, .pitch-graph ol { list-style: none; padding: 0; margin: 0; }
            .pitch-graph { margin-top: 2px; }
            .pitch-graph svg { height: 30px; }
            .sounds { margin-top: 6px; }
            .picture { padding: 0; overflow: hidden; background: #000; display: flex; align-items: center; justify-content: center; }
            .picture img { display: block; max-width: 100%; max-height: 260px; object-fit: contain; }
            .sentence { font-size: 26px; line-height: 1.6; margin: 18px auto 10px; max-width: 860px; }
            .sentence b, .sentence-front b { color: #b45309; font-weight: bold; }
            .nightMode .sentence b, .night_mode .sentence b,
            .nightMode .sentence-front b, .night_mode .sentence-front b { color: #f3ee9c; }
            .definition, .extra { font-family: sans-serif; text-align: left; max-width: 860px;
              margin-left: auto; margin-right: auto; }
            .definition { font-size: 18px; font-weight: 500; border-left: 5px solid #9ca3af; border-radius: 2px;
              background: #ececec; padding: 8px 14px; margin-top: 10px; margin-bottom: 14px; }
            .nightMode .definition, .night_mode .definition { background: #262626; border-left-color: #d1d5db; }
            .definition ol, .extra ol { padding-left: 1.4em; margin: 4px 0; }
            .extra { font-size: 16px; margin-top: 6px; margin-bottom: 6px; }
            .extra summary { text-align: center; cursor: pointer; font-weight: 600; }
            .extra-body { padding: 8px 14px; margin-top: 6px; border-left: 5px solid #9ca3af; background: #ececec; }
            .nightMode .extra-body, .night_mode .extra-body { background: #262626; }
            /* Extra Definitions holds every dictionary's entry: the first is already shown above,
               so hide it, and hide the whole fold when there is nothing else. */
            .extra-definitions .yomitan-glossary > ol > li:first-of-type { display: none; }
            .extra-definitions:not(:has(.yomitan-glossary > ol > li:nth-of-type(2))) { display: none; }
            .extra ul { padding-left: 1.2em; margin: 4px 0; }
            /* Dictionary entries repeat the word at the top and end with long lists of related
               words (e.g. 明鏡国語辞典). The card already shows the word, so keep only the meaning. */
            .definition [data-sc-class~="head"], .definition [data-sc-class~="ruigo-items"],
            .extra [data-sc-class~="head"], .extra [data-sc-class~="ruigo-items"] { display: none; }
            /* "Gaiji" are dictionary symbols drawn as small pictures (e.g. the 注意 mark): one letter big. */
            [data-sc-class~="gaiji"] > a > span { font-size: inherit !important;
              width: 1.1em !important; vertical-align: -0.15em !important; }
        """.trimIndent()
    }
}
