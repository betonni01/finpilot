package com.miniyi.finpilot

import com.miniyi.finpilot.sortie.Regles
import com.miniyi.finpilot.sortie.Regles.Position
import org.junit.Assert.*
import org.junit.Test

class ReglesTest {
    @Test fun phraseEntendue() {
        val p = "J'ai oublié le pain à la maison"
        assertTrue(Regles.entendu("attends j' ai oublié le pain à la maison je reviens", p))
        assertTrue(Regles.entendu("j ai oublier le pain a la maison", p))
        assertTrue(Regles.entendu("au secours aidez moi", Regles.PHRASE))
    }
    @Test fun phraseNonEntendue() {
        val p = "J'ai oublié le pain à la maison"
        for (t in listOf("", "je rentre à la maison", "j'ai acheté le pain", "le pain est à la maison")) assertFalse(t, Regles.entendu(t, p))
        for (t in listOf("aidez moi à porter ça", "les secours sont passés", "au revoir et merci")) assertFalse(t, Regles.entendu(t, Regles.PHRASE))
    }
    @Test fun phraseTropCourte() { assertFalse(Regles.phraseOk("au secours")); assertFalse(Regles.phraseOk("")); assertTrue(Regles.phraseOk(Regles.PHRASE)) }
    @Test fun numeros() {
        assertEquals("+2290197000000", Regles.numero("01 97 00 00 00"))
        assertEquals("+2290197000000", Regles.numero("97 00 00 00"))
        assertEquals("+2290197000000", Regles.numero("00229 01 97 00 00 00"))
        assertEquals("+2290197000000", Regles.numero("229 0197000000"))
        assertEquals("+33612345678", Regles.numero("+33 6 12 34 56 78"))
        for (t in listOf("", "117", "0612345678", "+22")) assertNull(t, Regles.numero(t))
    }
    @Test fun positions() {
        val vieux = Position(6.0, 2.0, 0, 10f)
        assertEquals(vieux, Regles.meilleure(vieux, Position(6.1, 2.1, 30_000, 500f)))
        assertEquals(6.1, Regles.meilleure(vieux, Position(6.1, 2.1, 120_000, 500f)).lat, 0.0)
        assertEquals(6.1, Regles.meilleure(vieux, Position(6.1, 2.1, 1_000, 5f)).lat, 0.0)
    }
    @Test fun messages() {
        val m = Regles.alerte("Awa", Position(6.370293, 2.391236, 0, 12.4f))
        assertTrue(m, m.contains("https://maps.google.com/?q=6.37029,2.39124") && m.contains("Awa") && m.contains("12 m"))
        assertTrue(Regles.alerte("", null).contains("Un proche"))
        // Alphabet simple des SMS : pas de signe qui double le prix.
        for (t in listOf(m, Regles.essai("Awa"), Regles.rassurer("Awa"))) assertTrue(t, t.all { it.code < 128 })
    }
}
