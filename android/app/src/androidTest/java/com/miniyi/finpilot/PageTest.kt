package com.miniyi.finpilot

import android.Manifest
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.rule.GrantPermissionRule
import com.miniyi.finpilot.voix.EcouteService
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Le vrai site dans l'appli : le pont est là, et l'écoute d'un mode continue écran éteint. */
@RunWith(AndroidJUnit4::class)
class PageTest {
    private val inst = InstrumentationRegistry.getInstrumentation()
    @get:Rule val perms: GrantPermissionRule = GrantPermissionRule.grant(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS)
    private fun shell(s: String) { inst.uiAutomation.executeShellCommand(s).use { android.os.ParcelFileDescriptor.AutoCloseInputStream(it).readBytes() } }
    private var page: MainActivity? = null
    private fun js(code: String): String {
        var r = ""; val done = CountDownLatch(1)
        inst.runOnMainSync { page!!.web.evaluateJavascript(code) { r = it; done.countDown() } }
        assertTrue("la page ne répond pas : $code", done.await(15, TimeUnit.SECONDS)); return r
    }
    private fun until(ms: Long, what: String, ok: () -> Boolean) { val end = System.currentTimeMillis() + ms; while (!ok()) { if (System.currentTimeMillis() > end) fail(what); Thread.sleep(300) } }

    @Test fun ecouteEcranEteint() {
        ActivityScenario.launch(MainActivity::class.java).use { s ->
            s.onActivity { page = it }
            until(120_000, "le site ne s'ouvre pas") { js("!!window.FinPilotAndroid && document.getElementById('root') && document.getElementById('root').hasChildNodes()") == "true" }
            // Même déroulé que listenAlways() du site : une écoute relancée dès qu'elle finit.
            js("""(function(){window.T={begin:0,end:0,err:[],ticks:0};setInterval(function(){T.ticks++},1000);
                window.dispatchEvent(new CustomEvent('finpilot-wake-pause',{detail:true}));
                (function run(){var r=new SpeechRecognition();r.onstart=function(){T.begin++};r.onerror=function(e){T.err.push(e.error)};r.onend=function(){T.end++;if(!window.STOP)setTimeout(run,120)};r.start()})()})()""")
            until(8000, "le service ne démarre pas") { EcouteService.running }
            shell("input keyevent KEYCODE_SLEEP"); Thread.sleep(20_000)
            assertTrue("service coupé écran éteint", EcouteService.running)
            assertEquals("la page se croit cachée", "\"visible\"", js("document.visibilityState"))
            val t0 = System.currentTimeMillis()
            while (js("T.begin>1 && T.begin>T.end") != "true") { if (System.currentTimeMillis() - t0 > 100_000) fail("pas d'écoute hors ligne : " + js("JSON.stringify(T)") + " " + page!!.etatDictee()); Thread.sleep(500) }
            android.util.Log.i("OREILLE", "écoute hors ligne après ${System.currentTimeMillis() - t0} ms")
            val a = js("T.ticks").toInt(); Thread.sleep(10_000); val b = js("T.ticks").toInt()
            assertTrue("la page est ralentie : ${b - a} s sur 10", b - a >= 8)
            // Changer de mode : false puis true aussitôt, le micro doit rester ouvert.
            js("window.dispatchEvent(new CustomEvent('finpilot-wake-pause',{detail:false}));setTimeout(function(){window.dispatchEvent(new CustomEvent('finpilot-wake-pause',{detail:true}));new SpeechRecognition().start()},700)")
            Thread.sleep(5000); assertTrue("coupé au changement de mode", EcouteService.running)
            js("window.STOP=1;window.dispatchEvent(new CustomEvent('finpilot-wake-pause',{detail:false}))")
            until(6000, "le service ne s'arrête pas") { !EcouteService.running }
            android.util.Log.i("OREILLE", "page : " + js("JSON.stringify(T)"))
            shell("input keyevent KEYCODE_WAKEUP"); shell("wm dismiss-keyguard")
        }
    }
}
