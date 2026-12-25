package com.miniyi.finpilot.sortie

import java.text.Normalizer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Règles du mode Sortie, sans rien d'Android : testées dans ReglesTest. */
object Regles {
    const val PHRASE = "au secours aidez-moi"
    private fun words(s: String) = Normalizer.normalize(s.lowercase(Locale.FRENCH), Normalizer.Form.NFD)
        .replace(Regex("\\p{Mn}+"), "").replace("œ", "oe").replace(Regex("[^a-z0-9]+"), " ").trim().split(' ').filter { it.isNotEmpty() }

    /** Une phrase trop courte partirait toute seule au milieu d'une conversation. */
    fun phraseOk(s: String): Boolean { val w = words(s); return w.size >= 3 && w.sumOf { it.length } >= 10 }

    /** Vrai si la phrase d'alerte est dans ce qui est entendu, avec un peu de tolérance (un mot mal compris). */
    fun entendu(heard: String, phrase: String): Boolean {
        val p = words(phrase); val h = words(heard)
        if (p.isEmpty() || h.isEmpty()) return false
        val want = p.joinToString("")
        for (len in maxOf(1, p.size - 1)..p.size + 1) for (i in 0..h.size - len) {
            if (distance(h.subList(i, i + len).joinToString(""), want) <= want.length / 5) return true
        }
        return false
    }
    private fun distance(a: String, b: String): Int {
        var prev = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            val cur = IntArray(b.length + 1); cur[0] = i
            for (j in 1..b.length) cur[j] = minOf(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
            prev = cur
        }
        return prev[b.length]
    }

    /** « 01 52 89 43 53 » → numéro composable. Au Bénin, dix chiffres qui commencent par 01. */
    fun numero(s: String): String? {
        val t = s.trim(); val d = t.filter { it.isDigit() }
        return when {
            t.startsWith("+") && d.length in 8..15 -> "+$d"
            d.startsWith("00") && d.length in 10..17 -> "+" + d.drop(2)
            d.length == 13 && d.startsWith("22901") -> "+$d"
            d.length == 10 && d.startsWith("01") -> "+229$d"
            d.length == 8 -> "+22901$d" // ancien numéro béninois, avant l'ajout de 01
            else -> null
        }
    }

    data class Position(val lat: Double, val lon: Double, val at: Long, val metres: Float)
    /** La nouvelle position remplace l'ancienne si elle est plus précise, ou si l'ancienne a plus de 90 secondes. */
    fun meilleure(old: Position?, new: Position) = if (old == null || new.metres <= old.metres || new.at - old.at > 90_000) new else old

    private fun heure(t: Long) = SimpleDateFormat("HH:mm", Locale.FRANCE).format(Date(t))
    // Sans « ê » ni emoji : un seul de ces signes double le prix du SMS.
    fun alerte(nom: String, pos: Position?): String {
        val qui = nom.trim().ifEmpty { "Un proche" }
        return "ALERTE FinPilot: $qui est peut-etre en danger. " + (pos?.let { lieu(it) } ?: "Position pas encore connue.") + " Appelle, puis previens la police si besoin."
    }
    fun suite(nom: String, pos: Position) = "FinPilot: nouvelle position de ${nom.trim().ifEmpty { "ton proche" }}. " + lieu(pos)
    fun rassurer(nom: String) = "FinPilot: ${nom.trim().ifEmpty { "ton proche" }} dit que tout va bien. Fin de l'alerte."
    fun essai(nom: String) = "FinPilot: ceci est un essai. ${nom.trim().ifEmpty { "Un proche" }} t'a choisi pour recevoir ses alertes. Rien a faire."
    private fun lieu(p: Position) = "Position a ${heure(p.at)} (a ${p.metres.toInt()} m pres): https://maps.google.com/?q=" + String.format(Locale.US, "%.5f,%.5f", p.lat, p.lon)
}
