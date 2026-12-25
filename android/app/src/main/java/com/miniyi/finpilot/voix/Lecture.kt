package com.miniyi.finpilot.voix

import android.content.Context
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONArray
import org.json.JSONObject

/** La voix de Pito : celle du téléphone (Google de préférence). */
class Lecture(c: Context, private val send: (JSONObject) -> Unit) {
    private var ready = false
    private val before = mutableListOf<() -> Unit>()
    private val tts: TextToSpeech = TextToSpeech(c.applicationContext) { status -> onInit(status) }

    private fun onInit(status: Int) {
        ready = status == TextToSpeech.SUCCESS
        if (ready) tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) = tell("tts.start", id)
            override fun onDone(id: String) = tell("tts.end", id)
            @Deprecated("ancien nom") override fun onError(id: String) = tell("tts.error", id)
            override fun onError(id: String, code: Int) = tell("tts.error", id)
            override fun onRangeStart(id: String, start: Int, end: Int, frame: Int) { send(JSONObject().put("t", "tts.word").put("id", id.toInt()).put("at", start)) }
        })
        announce(); before.forEach { it() }; before.clear()
    }
    private fun tell(t: String, id: String) = send(JSONObject().put("t", t).put("id", id.toInt()))

    fun announce() {
        if (!ready) return
        val list = JSONArray()
        try {
            for (v in tts.voices.orEmpty()) {
                if (v.locale.language != "fr" || v.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) == true) continue
                list.put(JSONObject().put("name", v.name).put("voiceURI", v.name).put("lang", v.locale.toLanguageTag()).put("localService", !v.isNetworkConnectionRequired).put("default", false))
            }
        } catch (_: Exception) { /* certains moteurs ne donnent pas leur liste */ }
        send(JSONObject().put("t", "tts.voices").put("voices", list))
    }
    fun speak(id: Int, text: String, rate: Float, pitch: Float, voice: String) {
        val go = {
            if (!ready) tell("tts.error", id.toString()) else {
                tts.language = java.util.Locale.FRANCE
                if (voice.isNotEmpty()) tts.voices?.firstOrNull { it.name == voice }?.let { tts.voice = it }
                tts.setSpeechRate(rate); tts.setPitch(pitch)
                if (tts.speak(text, TextToSpeech.QUEUE_ADD, Bundle(), id.toString()) != TextToSpeech.SUCCESS) tell("tts.error", id.toString())
            }
        }
        if (ready) go() else before += go
    }
    fun cancel() { before.clear(); if (ready) tts.stop() }
    fun close() = tts.shutdown()
}
