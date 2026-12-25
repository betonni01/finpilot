package com.miniyi.finpilot.sortie

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class Proche(val nom: String, val tel: String)

/** Réglages du mode Sortie, gardés sur le téléphone seulement. */
class Reglages(c: Context) {
    private val p = c.getSharedPreferences("sortie", Context.MODE_PRIVATE)
    var nom: String get() = p.getString("nom", "")!!; set(v) = p.edit().putString("nom", v.trim()).apply()
    var phrase: String get() = p.getString("phrase", Regles.PHRASE)!!; set(v) = p.edit().putString("phrase", v.trim()).apply()
    var proches: List<Proche>
        get() = JSONArray(p.getString("proches", "[]")).let { a -> List(a.length()) { a.getJSONObject(it).run { Proche(getString("nom"), getString("tel")) } } }
        set(v) = p.edit().putString("proches", JSONArray(v.map { JSONObject().put("nom", it.nom).put("tel", it.tel) }).toString()).apply()
}
