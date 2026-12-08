package dev.animeapp

import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction

/** One subtitle line, shown from [start] to [end] (seconds of video time). */
data class SubtitleCue(val start: Double, val end: Double, val text: String)

/** Reads .srt, .vtt and .ass/.ssa subtitle files. */
object Subtitles {

    fun parse(bytes: ByteArray): List<SubtitleCue> {
        val text = decode(bytes).replace("\r\n", "\n").replace('\r', '\n')
        val cues = if (text.contains("[Events]", ignoreCase = true) && text.contains("Dialogue:")) {
            parseAss(text)
        } else {
            parseSrt(text)
        }
        return cues.filter { it.text.isNotBlank() && it.end > it.start }.sortedBy { it.start }
    }

    /** Most files are UTF-8; older Japanese ones are often Shift-JIS. */
    private fun decode(bytes: ByteArray): String {
        if (bytes.size >= 3 && bytes[0] == 0xEF.toByte() && bytes[1] == 0xBB.toByte() && bytes[2] == 0xBF.toByte()) {
            return String(bytes, 3, bytes.size - 3, Charsets.UTF_8)
        }
        if (bytes.size >= 2 && bytes[0] == 0xFF.toByte() && bytes[1] == 0xFE.toByte()) {
            return String(bytes, 2, bytes.size - 2, Charsets.UTF_16LE)
        }
        if (bytes.size >= 2 && bytes[0] == 0xFE.toByte() && bytes[1] == 0xFF.toByte()) {
            return String(bytes, 2, bytes.size - 2, Charsets.UTF_16BE)
        }
        return try {
            Charsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes))
                .toString()
        } catch (_: CharacterCodingException) {
            val shiftJis = runCatching { Charset.forName("windows-31j") }.getOrNull()
                ?: Charset.forName("Shift_JIS")
            String(bytes, shiftJis)
        }
    }

    // 00:01:02,345 --> 00:01:04,000  (hours are optional in .vtt)
    private val SRT_TIME = Regex(
        """(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})"""
    )

    private fun parseSrt(text: String): List<SubtitleCue> {
        val cues = mutableListOf<SubtitleCue>()
        for (block in text.split(Regex("""\n\s*\n"""))) {
            val lines = block.trim('\n').split('\n')
            val timeIndex = lines.indexOfFirst { SRT_TIME.containsMatchIn(it) }
            if (timeIndex < 0) continue
            val m = SRT_TIME.find(lines[timeIndex])!!.groupValues
            val start = seconds(m[1], m[2], m[3], m[4])
            val end = seconds(m[5], m[6], m[7], m[8])
            val body = lines.drop(timeIndex + 1).joinToString("\n")
                .replace(Regex("<[^>]*>"), "")
                .replace(Regex("""\{\\[^}]*\}"""), "")
                .replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
                .trim()
            cues += SubtitleCue(start, end, body)
        }
        return cues
    }

    private fun seconds(h: String, m: String, s: String, fraction: String): Double =
        (h.toIntOrNull() ?: 0) * 3600.0 + m.toInt() * 60.0 + s.toInt() +
            fraction.padEnd(3, '0').toInt() / 1000.0

    private fun parseAss(text: String): List<SubtitleCue> {
        val cues = mutableListOf<SubtitleCue>()
        var inEvents = false
        var format = listOf("layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text")
        for (line in text.split('\n')) {
            val trimmed = line.trim()
            if (trimmed.startsWith("[")) {
                inEvents = trimmed.equals("[Events]", ignoreCase = true)
                continue
            }
            if (!inEvents) continue
            if (trimmed.startsWith("Format:", ignoreCase = true)) {
                format = trimmed.substringAfter(':').split(',').map { it.trim().lowercase() }
                continue
            }
            if (!trimmed.startsWith("Dialogue:", ignoreCase = true)) continue
            val parts = trimmed.substringAfter(':').split(',', limit = format.size).map { it.trim() }
            if (parts.size < format.size) continue
            val raw = parts[format.indexOf("text").takeIf { it >= 0 } ?: continue]
            // Drawings (\p1 …) are shapes, not words.
            if (Regex("""\\p[1-9]""").containsMatchIn(raw)) continue
            val start = assTime(parts[format.indexOf("start")]) ?: continue
            val end = assTime(parts[format.indexOf("end")]) ?: continue
            val body = raw
                .replace(Regex("""\{[^}]*\}"""), "")
                .replace("\\N", "\n").replace("\\n", "\n").replace("\\h", " ")
                .trim()
            cues += SubtitleCue(start, end, body)
        }
        return cues
    }

    // h:mm:ss.cc
    private fun assTime(value: String): Double? {
        val m = Regex("""(\d+):(\d{2}):(\d{2})[.,](\d{1,3})""").matchEntire(value.trim())?.groupValues ?: return null
        val fraction = m[4]
        val fractionSeconds = fraction.toInt() / Math.pow(10.0, fraction.length.toDouble())
        return m[1].toInt() * 3600.0 + m[2].toInt() * 60.0 + m[3].toInt() + fractionSeconds
    }
}
