package com.miniyi.finpilot

import android.Manifest
import android.content.Intent
import android.media.MediaExtractor
import android.media.MediaFormat
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.rule.GrantPermissionRule
import com.miniyi.finpilot.sortie.*
import com.miniyi.finpilot.voix.*
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.vosk.Model
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Sur un téléphone simulé : enregistrement, fiche, écran éteint, alerte, et reconnaissance hors ligne. */
@RunWith(AndroidJUnit4::class)
class SortieTest {
    private val inst = InstrumentationRegistry.getInstrumentation()
    private val c = inst.targetContext
    @get:Rule val perms: GrantPermissionRule = GrantPermissionRule.grant(Manifest.permission.RECORD_AUDIO, Manifest.permission.SEND_SMS, Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.POST_NOTIFICATIONS)

    @Before fun clean() { SortieService.dossier(c).deleteRecursively(); Reglages(c).apply { nom = "Awa"; phrase = Regles.PHRASE; proches = listOf(Proche("Koffi", "5556")) } }
    private fun ask(a: String) { c.startService(Intent(c, SortieService::class.java).setAction(a)) }
    private fun shell(s: String) { inst.uiAutomation.executeShellCommand(s).use { android.os.ParcelFileDescriptor.AutoCloseInputStream(it).readBytes() } }
    private fun until(ms: Long, what: String, ok: () -> Boolean) { val end = System.currentTimeMillis() + ms; while (!ok()) { if (System.currentTimeMillis() > end) fail(what); Thread.sleep(200) } }

    @Test fun sortieEcranEteintAvecAlerte() {
        ActivityScenario.launch(SortieActivity::class.java).use {
            it.onActivity { ask(SortieService.DEMARRER) }
            until(8000, "pas démarrée") { SortieService.etat.running }
            shell("input keyevent KEYCODE_SLEEP"); Thread.sleep(15_000)
            assertTrue("coupée écran éteint", SortieService.etat.running)
            ask(SortieService.ALERTER)
            until(3000, "pas de compte") { SortieService.etat.phase == Phase.COMPTE }
            ask(SortieService.ANNULER)
            until(3000, "pas annulée") { SortieService.etat.phase == Phase.CALME }
            ask(SortieService.ALERTER)
            until(20_000, "alerte non partie") { SortieService.etat.phase == Phase.ALERTE }
            until(100_000, "SMS sans réponse") { SortieService.etat.sent + SortieService.etat.failed > 0 }
            assertEquals("SMS non parti", 1, SortieService.etat.sent)
            shell("input keyevent KEYCODE_WAKEUP"); shell("wm dismiss-keyguard")
            ask(SortieService.RASSURER); ask(SortieService.ARRETER)
            until(8000, "pas arrêtée") { !SortieService.etat.running }
        }
        val d = SortieService.dossier(c).listFiles()!!.single()
        val fiche = File(d, Enregistreur.FICHE).readText()
        for (t in listOf("Sortie commencée", "Alerte annulée", "Alerte envoyée à Koffi", "SMS parti vers Koffi", "Empreinte SHA-256")) assertTrue("$t absent de :\n$fiche", fiche.contains(t))
        assertTrue("son trop court", seconds(File(d, "partie-01.aac")) > 20)
    }

    private fun seconds(f: File): Double {
        val x = MediaExtractor(); x.setDataSource(f.path); assertEquals(MediaFormat.MIMETYPE_AUDIO_AAC, x.getTrackFormat(0).getString(MediaFormat.KEY_MIME)); x.selectTrack(0)
        var last = 0L; val b = ByteBuffer.allocate(65536); while (x.readSampleData(b, 0) >= 0) { last = x.sampleTime; x.advance() }
        return last / 1e6
    }

    /** Voix de synthèse (fichiers .pcm des assets, 16 kHz) : ce que l'oreille hors ligne comprend vraiment. */
    @Test fun oreilleHorsLigne() {
        var m: Model? = null; val got = CountDownLatch(1)
        inst.runOnMainSync { Modele.get(c) { m = it; got.countDown() } }
        assertTrue(got.await(90, TimeUnit.SECONDS)); assertNotNull("modèle absent", m)
        val said = StringBuilder()
        for (name in inst.context.assets.list("")!!.filter { it.endsWith(".pcm") }) {
            val b = ByteBuffer.wrap(inst.context.assets.open(name).readBytes()).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            val pcm = ShortArray(b.remaining()).also { b.get(it) }; val heard = StringBuilder()
            Oreille(m!!) { t, f -> if (f) heard.append(t).append(' ') }.use { e -> var o = 0; while (o < pcm.size) { val n = minOf(3200, pcm.size - o); e.feed(pcm.copyOfRange(o, o + n), n); o += n }; e.finish() }
            android.util.Log.i("OREILLE", "$name : $heard"); said.append(name).append(": ").append(heard).append('\n')
        }
        assertTrue(said.toString(), Regles.entendu(said.toString(), Regles.PHRASE))
    }
}
