package com.miniyi.finpilot.sortie

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import com.miniyi.finpilot.voix.RATE
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Écrit le son dans le dossier d'une sortie. Format AAC « ADTS » : si le téléphone s'éteint d'un coup,
 * tout ce qui précède reste lisible. Un nouveau fichier toutes les 10 minutes (environ 2,4 Mo).
 */
class Enregistreur(val dossier: File) : AutoCloseable {
    private val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC).apply {
        configure(MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, RATE, 1).apply {
            setInteger(MediaFormat.KEY_BIT_RATE, 32000)
            setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384)
        }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        start()
    }
    private val info = MediaCodec.BufferInfo()
    private var out: FileOutputStream? = null
    private var file: File? = null
    private var part = 0
    private var inPart = 0L
    private var total = 0L

    fun write(pcm: ShortArray, n: Int) {
        if (out == null || inPart >= RATE * 600L) next()
        var o = 0
        while (o < n) {
            val k = codec.dequeueInputBuffer(200_000)
            if (k < 0) { drain(); continue }
            val b = codec.getInputBuffer(k)!!.order(ByteOrder.LITTLE_ENDIAN); b.clear()
            val m = minOf(n - o, b.remaining() / 2)
            b.asShortBuffer().put(pcm, o, m)
            codec.queueInputBuffer(k, 0, m * 2, total * 1_000_000 / RATE, 0)
            o += m; total += m; inPart += m; drain()
        }
    }
    private fun drain(wait: Long = 0): Boolean {
        while (true) {
            val k = codec.dequeueOutputBuffer(info, wait)
            if (k == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) continue
            if (k < 0) return false
            if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) frame(codec.getOutputBuffer(k)!!)
            codec.releaseOutputBuffer(k, false)
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return true
        }
    }
    private fun frame(b: ByteBuffer) {
        val n = info.size + 7
        // En-tête ADTS : AAC-LC, 16 kHz (indice 8), 1 voie.
        val f = ByteArray(n)
        f[0] = 0xFF.toByte(); f[1] = 0xF1.toByte(); f[2] = ((1 shl 6) or (8 shl 2)).toByte()
        f[3] = ((1 shl 6) or (n shr 11)).toByte(); f[4] = (n shr 3).toByte(); f[5] = (((n and 7) shl 5) or 0x1F).toByte(); f[6] = 0xFC.toByte()
        b.position(info.offset); b.get(f, 7, info.size)
        out?.write(f)
    }
    private fun next() {
        endPart(); part++; inPart = 0
        file = File(dossier, String.format(Locale.US, "partie-%02d.aac", part)); out = FileOutputStream(file!!)
    }
    private fun endPart() {
        val f = file ?: return
        out?.apply { fd.sync(); close() }; out = null; file = null
        noter("${f.name} terminé. Empreinte SHA-256 : ${empreinte(f)}")
    }
    /** Ajoute une ligne à la fiche de la sortie. */
    @Synchronized fun noter(t: String) = noter(dossier, t)
    override fun close() {
        try { val k = codec.dequeueInputBuffer(500_000); if (k >= 0) { codec.queueInputBuffer(k, 0, 0, total * 1_000_000 / RATE, MediaCodec.BUFFER_FLAG_END_OF_STREAM); drain(500_000) } } catch (_: Exception) { /* fin forcée */ }
        codec.release(); endPart()
    }
    companion object {
        const val FICHE = "fiche.txt"
        private val lock = Any()
        fun noter(d: File, t: String) = synchronized(lock) { File(d, FICHE).appendText(SimpleDateFormat("dd/MM/yyyy HH:mm:ss", Locale.FRANCE).format(Date()) + "  " + t + "\n") }
        fun empreinte(f: File): String {
            val md = MessageDigest.getInstance("SHA-256")
            f.inputStream().use { s -> val b = ByteArray(65536); while (true) { val n = s.read(b); if (n < 0) break; md.update(b, 0, n) } }
            return md.digest().joinToString("") { "%02x".format(it) }
        }
    }
}
