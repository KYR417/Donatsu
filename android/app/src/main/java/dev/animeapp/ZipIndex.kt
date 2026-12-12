package dev.animeapp

import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction

/**
 * Reads the table of contents of a .zip file (its "central directory"), without unpacking it.
 * Big zips (over 4 GB, "Zip64") work too.
 *
 * A file stored without compression ([Entry.method] 0) lies in the zip byte for byte, from
 * [dataOffset] on: the Player plays such a video straight from the zip. A compressed file
 * (method 8, "deflate") has to be unpacked first.
 */
object ZipIndex {

    class Entry(
        val name: String,
        val method: Int,
        val headerOffset: Long,
        val packedSize: Long,
        val size: Long,
        val encrypted: Boolean,
    ) {
        val isFolder get() = name.endsWith('/')
    }

    private const val END = 0x06054b50
    private const val END64_LOCATOR = 0x07064b50
    private const val END64 = 0x06064b50
    private const val CENTRAL = 0x02014b50
    private const val LOCAL = 0x04034b50
    private const val MAX_DIRECTORY = 64L * 1024 * 1024

    /** All entries of the zip in [channel]. Throws IOException if it is not a zip. */
    fun read(channel: FileChannel): List<Entry> {
        val fileSize = channel.size()
        val tailSize = minOf(fileSize, 22L + 65535).toInt()
        if (tailSize < 22) throw IOException("not a zip")
        val tail = readAt(channel, fileSize - tailSize, tailSize)
        val end = (tailSize - 22 downTo 0).firstOrNull { tail.getInt(it) == END } ?: throw IOException("not a zip")

        var count = u16(tail, end + 10).toLong()
        var directorySize = u32(tail, end + 12)
        var directoryOffset = u32(tail, end + 16)
        if (end >= 20 && tail.getInt(end - 20) == END64_LOCATOR) {
            val end64 = readAt(channel, tail.getLong(end - 20 + 8), 56)
            if (end64.getInt(0) == END64) {
                count = end64.getLong(32)
                directorySize = end64.getLong(40)
                directoryOffset = end64.getLong(48)
            }
        }
        if (directorySize !in 0..MAX_DIRECTORY || directoryOffset + directorySize > fileSize) throw IOException("bad zip")

        val directory = readAt(channel, directoryOffset, directorySize.toInt())
        val entries = ArrayList<Entry>()
        var at = 0
        while (entries.size < count && at + 46 <= directory.limit() && directory.getInt(at) == CENTRAL) {
            val flags = u16(directory, at + 8)
            val method = u16(directory, at + 10)
            var packed = u32(directory, at + 20)
            var size = u32(directory, at + 24)
            val nameLength = u16(directory, at + 28)
            val extraLength = u16(directory, at + 30)
            val commentLength = u16(directory, at + 32)
            var header = u32(directory, at + 42)
            val nameBytes = ByteArray(nameLength)
            directory.position(at + 46)
            directory.get(nameBytes)

            var unicodeName: String? = null
            var extra = at + 46 + nameLength
            val extraEnd = extra + extraLength
            while (extra + 4 <= extraEnd) {
                val id = u16(directory, extra)
                val length = u16(directory, extra + 2)
                val data = extra + 4
                if (id == 0x0001) {
                    // Zip64: the real sizes / offset, in this order, for those that did not fit.
                    var field = data
                    if (size == 0xffffffffL) size = directory.getLong(field).also { field += 8 }
                    if (packed == 0xffffffffL) packed = directory.getLong(field).also { field += 8 }
                    if (header == 0xffffffffL) header = directory.getLong(field)
                } else if (id == 0x7075 && length > 5) {
                    // Info-ZIP: the name in UTF-8 (when the main one is in an old code page).
                    val bytes = ByteArray(length - 5)
                    directory.position(data + 5)
                    directory.get(bytes)
                    unicodeName = String(bytes, Charsets.UTF_8)
                }
                extra = data + length
            }

            val name = unicodeName ?: decodeName(nameBytes, flags and 0x800 != 0)
            entries += Entry(name, method, header, packed, size, flags and 1 != 0)
            at += 46 + nameLength + extraLength + commentLength
        }
        return entries
    }

    /** Where [entry]'s bytes start in the zip (after its local header). */
    fun dataOffset(channel: FileChannel, entry: Entry): Long {
        val local = readAt(channel, entry.headerOffset, 30)
        if (local.getInt(0) != LOCAL) throw IOException("bad zip entry")
        return entry.headerOffset + 30 + u16(local, 26) + u16(local, 28)
    }

    /** Names are UTF-8 when the zip says so; otherwise often Shift_JIS (Japanese Windows). */
    private fun decodeName(bytes: ByteArray, utf8: Boolean): String {
        if (utf8) return String(bytes, Charsets.UTF_8)
        val strict = Charsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
        return try {
            strict.decode(ByteBuffer.wrap(bytes)).toString()
        } catch (_: CharacterCodingException) {
            val shiftJis = runCatching { Charset.forName("Shift_JIS") }.getOrNull()
            String(bytes, shiftJis ?: Charsets.ISO_8859_1)
        }
    }

    private fun readAt(channel: FileChannel, position: Long, size: Int): ByteBuffer {
        val buffer = ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN)
        while (buffer.hasRemaining()) {
            if (channel.read(buffer, position + buffer.position()) < 0) throw IOException("zip ends early")
        }
        return buffer
    }

    private fun u16(buffer: ByteBuffer, at: Int) = buffer.getShort(at).toInt() and 0xffff
    private fun u32(buffer: ByteBuffer, at: Int) = buffer.getInt(at).toLong() and 0xffffffffL
}
