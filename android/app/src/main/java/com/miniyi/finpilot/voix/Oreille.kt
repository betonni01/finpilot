package com.miniyi.finpilot.voix

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import org.vosk.android.StorageService
import kotlin.concurrent.thread

/** Le modèle français hors ligne, chargé une seule fois et partagé. Le son ne quitte jamais le téléphone. */
object Modele {
    private var model: Model? = null
    private var waiting: MutableList<(Model?) -> Unit>? = null
    /** À appeler sur le fil principal. */
    fun get(c: Context, then: (Model?) -> Unit) {
        model?.let { then(it); return }
        waiting?.let { it += then; return }
        val list = mutableListOf(then); waiting = list
        fun done(m: Model?) { model = m; waiting = null; list.forEach { it(m) } }
        StorageService.unpack(c.applicationContext, "model-fr", "modele", { done(it) }, { done(null) })
    }
}

/** Transforme un son 16 kHz en phrases. onText(texte, fini) est appelé sur le fil de l'enregistrement. */
class Oreille(model: Model, private val onText: (String, Boolean) -> Unit) : AutoCloseable {
    private val rec = Recognizer(model, 16000f)
    private var last = ""
    fun feed(pcm: ShortArray, n: Int) {
        if (rec.acceptWaveForm(pcm, n)) { last = ""; say(JSONObject(rec.result).optString("text"), true) }
        else { val p = JSONObject(rec.partialResult).optString("partial"); if (p != last) { last = p; say(p, false) } }
    }
    fun finish() { say(JSONObject(rec.finalResult).optString("text"), true) }
    private fun say(t: String, final: Boolean) { if (t.isNotBlank() && t != "euh") onText(t, final) }
    override fun close() = rec.close()
}

const val RATE = 16000
@SuppressLint("MissingPermission")
fun openMic(): AudioRecord? {
    val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (min <= 0) return null
    return try {
        // Une grande réserve (4 s) : rien n'est perdu si le téléphone est occupé un instant.
        val r = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, RATE * 2 * 4))
        if (r.state != AudioRecord.STATE_INITIALIZED) { r.release(); null } else { r.startRecording(); r }
    } catch (_: Exception) { null }
}

/** Écoute hors ligne, écran allumé ou éteint, jusqu'à stop(). Les rappels arrivent sur le fil principal. */
class EcouteLocale(private val c: Context, private val onText: (String, Boolean) -> Unit, private val onBegin: () -> Unit, private val onEnd: (String?) -> Unit) {
    @Volatile private var on = true
    @Volatile private var drop = false
    private val main = Handler(Looper.getMainLooper())
    fun start() = Modele.get(c) { m ->
        if (!on) { onEnd(null); return@get }
        if (m == null) { onEnd("service-not-allowed"); return@get }
        thread(name = "pito-ecoute") {
            var error: String? = null
            val mic = openMic()
            if (mic == null) error = "audio-capture" else {
                main.post(onBegin)
                val ear = Oreille(m) { t, f -> main.post { if (!drop) onText(t, f) } }
                val buf = ShortArray(RATE / 5)
                while (on) { val n = mic.read(buf, 0, buf.size); if (n < 0) { error = "audio-capture"; break }; if (n > 0) ear.feed(buf, n) }
                mic.stop(); mic.release()
                if (!drop) ear.finish()
                ear.close()
            }
            main.post { onEnd(error) }
        }
    }
    fun stop() { on = false }
    fun abort() { drop = true; on = false }
}
