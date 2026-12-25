package com.miniyi.finpilot.voix

import android.app.Activity
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Bundle
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import com.miniyi.finpilot.sortie.SortieService
import org.json.JSONArray
import org.json.JSONObject

/**
 * Répond aux écoutes demandées par la page. À l'écran et avec Internet : le service vocal de Google, plus précis.
 * Écran éteint, sans Internet ou pendant une Sortie : l'écoute du téléphone, hors ligne.
 * Une seule écoute à la fois. Tout se passe sur le fil principal.
 */
class Dictee(private val a: Activity, private val send: (JSONObject) -> Unit) {
    private var id = 0
    private var google: SpeechRecognizer? = null
    private var local: EcouteLocale? = null
    private var shown = false
    private var paused = false
    private var googleBadUntil = 0L

    fun start(newId: Int) {
        if (id != 0) release()
        id = newId
        // Arrêtée depuis la notification : la page attend, micro fermé, jusqu'au retour dans l'appli.
        if (paused) { say(newId, "stt.begin"); return }
        if (useGoogle()) startGoogle(newId) else startLocal(newId)
    }
    fun stop(i: Int) { if (i == id) { if (google != null) google?.stopListening() else local?.stop() ?: end(i) } }
    fun abort(i: Int) { if (i == id) release() }
    fun pause() { paused = !shown; release(); }
    fun close() { release() }
    override fun toString() = "écoute $id, google=${google != null}, local=${local != null}, écran=$shown, pause=$paused"
    /** On passe de Google à l'écoute hors ligne (et retour) quand l'écran s'éteint ou se rallume : la page relance aussitôt. */
    fun visible(v: Boolean) {
        shown = v
        if (v) paused = false
        if (id == 0) return
        if (v) { if (local != null) local?.stop() else if (google == null) release() } else if (google != null) release()
    }

    private fun release() {
        val i = id; id = 0
        google?.let { it.setRecognitionListener(null); it.cancel(); it.destroy() }; google = null
        local?.abort(); local = null
        if (i != 0) say(i, "stt.end")
    }
    private fun useGoogle(): Boolean {
        if (!shown || SortieService.etat.running || SystemClock.elapsedRealtime() < googleBadUntil || !SpeechRecognizer.isRecognitionAvailable(a)) return false
        val cm = a.getSystemService(ConnectivityManager::class.java)
        return cm.getNetworkCapabilities(cm.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
    }

    private fun startLocal(i: Int) {
        local = EcouteLocale(a.applicationContext,
            { t, final -> if (i == id) text(i, listOf(NOM.replace(t, "Pito")), final) },
            { if (i == id) say(i, "stt.begin") },
            { err -> if (i == id) { if (err != null) error(i, err); local = null; end(i) } }).also { it.start() }
    }

    private fun startGoogle(i: Int) {
        val r = SpeechRecognizer.createSpeechRecognizer(a); google = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(p: Bundle?) { if (i == id) say(i, "stt.begin") }
            override fun onPartialResults(b: Bundle?) { words(b).firstOrNull { it.isNotBlank() }?.let { if (i == id) text(i, listOf(it), false) } }
            override fun onResults(b: Bundle?) { val w = words(b).filter { it.isNotBlank() }.take(3); if (i == id) { if (w.isNotEmpty()) text(i, w, true); finish() } }
            override fun onError(e: Int) {
                if (i != id) return
                val name = when (e) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "service-not-allowed"
                    else -> null
                }
                if (name == "no-speech") { error(i, name); finish(); return }
                // Google ne répond pas, ou n'a pas le droit au micro : le téléphone écoute lui-même pendant 10 minutes.
                if (e != SpeechRecognizer.ERROR_CLIENT && e != SpeechRecognizer.ERROR_RECOGNIZER_BUSY) googleBadUntil = SystemClock.elapsedRealtime() + 600_000
                google?.destroy(); google = null
                startLocal(i)
            }
            private fun finish() { google?.destroy(); google = null; end(i) }
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(v: Float) {}
            override fun onBufferReceived(b: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(t: Int, b: Bundle?) {}
        })
        r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "fr-FR")
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3))
    }
    private fun words(b: Bundle?) = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION).orEmpty()
    private fun text(i: Int, alts: List<String>, final: Boolean) = send(JSONObject().put("t", "stt.text").put("id", i).put("final", final).put("alts", JSONArray(alts)))
    private fun error(i: Int, e: String) = send(JSONObject().put("t", "stt.error").put("id", i).put("error", e))
    private fun end(i: Int) { if (i == id) id = 0; say(i, "stt.end") }
    private fun say(i: Int, t: String) = send(JSONObject().put("t", t).put("id", i))

    private companion object {
        /** « Pito » n'est pas dans le dictionnaire du modèle hors ligne : voici ce qu'il écrit à la place (mesuré). */
        val NOM = Regex("\\b(?:pitot|pitou|petto|vito|python)\\b")
    }
}
