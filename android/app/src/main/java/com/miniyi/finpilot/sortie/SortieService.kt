package com.miniyi.finpilot.sortie

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.StatFs
import android.os.VibrationEffect
import android.os.Vibrator
import android.telephony.SmsManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.miniyi.finpilot.R
import com.miniyi.finpilot.voix.Modele
import com.miniyi.finpilot.voix.Oreille
import com.miniyi.finpilot.voix.RATE
import com.miniyi.finpilot.voix.openMic
import org.vosk.Model
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.concurrent.thread

/** Ce que l'écran et la notification montrent. */
data class Etat(val running: Boolean = false, val since: Long = 0, val phase: Phase = Phase.CALME, val until: Long = 0, val sent: Int = 0, val failed: Int = 0, val warning: String? = null)
enum class Phase { CALME, COMPTE, ALERTE }

/**
 * Mode Sortie : enregistre le son, suit la position, et prévient les proches par SMS quand la personne touche
 * « Alerter » ou dit sa phrase d'alerte. Tout reste sur le téléphone, sauf les SMS d'alerte.
 */
class SortieService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var set: Reglages
    private lateinit var dir: File
    private var lock: PowerManager.WakeLock? = null
    private var pos: Regles.Position? = null
    private var sentPos: Regles.Position? = null
    private var updates = 0
    @Volatile private var recording = false
    private var recorder: Thread? = null

    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(i: Intent?, flags: Int, startId: Int): Int {
        when (i?.action) {
            DEMARRER -> begin()
            ALERTER -> if (etat.running) count("Bouton Alerter touché.")
            ANNULER -> if (etat.phase == Phase.COMPTE) { main.removeCallbacks(fire); note("Alerte annulée avant l'envoi."); update(etat.copy(phase = Phase.CALME, until = 0)) }
            RASSURER -> if (etat.phase == Phase.ALERTE) { main.removeCallbacks(follow); note("Fin de l'alerte."); send(Regles.rassurer(set.nom), false); update(etat.copy(phase = Phase.CALME, sent = 0, failed = 0)) }
            ARRETER -> { if (etat.running) note("Sortie terminée."); stopSelf() }
        }
        if (!etat.running) stopSelf()
        return START_NOT_STICKY
    }

    private fun has(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED
    private fun note(t: String) = Enregistreur.noter(dir, t)

    private fun begin() {
        if (etat.running) return
        set = Reglages(this)
        val now = System.currentTimeMillis()
        etat = Etat(running = true, since = now)
        val where = has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION)
        try {
            ServiceCompat.startForeground(this, 2, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or if (where) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0)
        } catch (_: Exception) { update(Etat()); return }
        dir = File(dossier(this), SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date(now))).apply { mkdirs() }
        note("Sortie commencée. Téléphone : ${Build.MANUFACTURER} ${Build.MODEL}.")
        lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "finpilot:sortie").apply { acquire(24 * 3600_000L) }
        ContextCompat.registerReceiver(this, smsDone, IntentFilter(SMS_PARTI), ContextCompat.RECEIVER_NOT_EXPORTED)
        if (where) locate() else note("Position non autorisée.")
        // L'enregistrement commence tout de suite ; la phrase d'alerte marche dès que le modèle vocal est chargé.
        recording = true
        recorder = thread(name = "sortie-son") { record() }
        Modele.get(this) { m -> model = m; if (m == null && etat.running) { note("Phrase d'alerte indisponible sur ce téléphone."); update(etat.copy(warning = "La phrase d'alerte ne marche pas sur ce téléphone. Le bouton Alerter marche.")) } }
        update(etat)
    }

    // ------------------------------------------------------------------ son
    @Volatile private var model: Model? = null
    private fun record() {
        var enc: Enregistreur? = null; var ear: Oreille? = null
        var mic = openMic(); var muted = false; var lastCheck = 0L
        try {
            val e = Enregistreur(dir); enc = e
            val buf = ShortArray(RATE / 5)
            while (recording) {
                val n = mic?.read(buf, 0, buf.size) ?: -1
                if (n < 0) { // un appel ou une autre appli a pris le micro : on le reprend dès que possible
                    if (!muted) { muted = true; e.noter("Micro indisponible."); warn("Le micro est pris par une autre appli. J'essaie de le reprendre.") }
                    mic?.release(); mic = null; Thread.sleep(2000); mic = openMic(); continue
                }
                e.write(buf, n)
                val m = model
                if (ear == null && m != null) ear = Oreille(m) { t, final -> if (final) e.noter("Entendu (texte approximatif) : $t"); if (Regles.entendu(t, set.phrase)) main.post { if (etat.running) count("Phrase d'alerte entendue.") } }
                ear?.feed(buf, n)
                val now = System.currentTimeMillis()
                if (now - lastCheck > 5000) {
                    lastCheck = now
                    val silenced = Build.VERSION.SDK_INT >= 29 && mic?.activeRecordingConfiguration?.isClientSilenced == true
                    if (silenced != muted) { muted = silenced; e.noter(if (silenced) "Micro coupé par une autre appli ou un appel." else "Le micro enregistre de nouveau."); warn(if (silenced) "Le micro est pris par une autre appli ou un appel." else null) }
                    if (StatFs(dir.path).availableBytes < 200_000_000) { e.noter("Mémoire du téléphone presque pleine : enregistrement arrêté."); warn("Mémoire pleine : l'enregistrement est arrêté. L'alerte marche encore."); break }
                }
            }
            ear?.finish()
        } catch (x: Exception) {
            note("Enregistrement arrêté : ${x.javaClass.simpleName}."); warn("L'enregistrement s'est arrêté. L'alerte marche encore.")
        } finally { try { mic?.stop() } catch (_: Exception) { }; mic?.release(); ear?.close(); enc?.close() }
    }
    private fun warn(t: String?) { main.post { if (etat.running) update(etat.copy(warning = t)) } }

    // ------------------------------------------------------------------ position
    private val gps = object : LocationListener {
        override fun onLocationChanged(l: Location) { place(l) }
        override fun onProviderEnabled(p: String) {}
        override fun onProviderDisabled(p: String) {}
        @Deprecated("appelé par les anciens Android") override fun onStatusChanged(p: String?, s: Int, b: Bundle?) {}
    }
    private var noted = 0L
    private fun place(l: Location) {
        pos = Regles.meilleure(pos, Regles.Position(l.latitude, l.longitude, l.time, l.accuracy))
        val p = pos!!
        if (p.at - noted > 60_000) { noted = p.at; note(String.format(Locale.US, "Position : %.5f,%.5f (à %d m près)", p.lat, p.lon, p.metres.toInt())) }
        // Première position précise après une alerte partie sans : on l'envoie aussitôt.
        if (etat.phase == Phase.ALERTE && sentPos == null) sendPlace()
    }
    @SuppressLint("MissingPermission")
    private fun locate(every: Long = 60_000) {
        val lm = getSystemService(LocationManager::class.java)
        lm.removeUpdates(gps)
        val all = lm.allProviders
        val use = (if (Build.VERSION.SDK_INT >= 31) listOf(LocationManager.FUSED_PROVIDER) else emptyList()) + LocationManager.NETWORK_PROVIDER + LocationManager.GPS_PROVIDER
        for (p in use) if (p in all) try {
            lm.getLastKnownLocation(p)?.let { if (System.currentTimeMillis() - it.time < 300_000) place(it) }
            lm.requestLocationUpdates(p, every, 0f, gps, Looper.getMainLooper())
        } catch (_: SecurityException) { /* seulement la position approximative est autorisée */ }
    }

    // ------------------------------------------------------------------ alerte
    private val fire = Runnable { alert() }
    private fun count(why: String) {
        if (etat.phase != Phase.CALME) return
        note("$why Alerte dans $DELAI secondes.")
        update(etat.copy(phase = Phase.COMPTE, until = System.currentTimeMillis() + DELAI * 1000L))
        // Une vibration, jamais un son : la personne le sent, un agresseur ne l'entend pas.
        getSystemService(Vibrator::class.java).vibrate(VibrationEffect.createWaveform(longArrayOf(0, 200, 150, 200), -1))
        if (has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION)) locate(5_000)
        main.postDelayed(fire, DELAI * 1000L)
    }
    private fun alert() {
        updates = 0; sentPos = pos
        update(etat.copy(phase = Phase.ALERTE, until = 0, sent = 0, failed = 0))
        note("Alerte envoyée à ${set.proches.joinToString { it.nom }}.")
        send(Regles.alerte(set.nom, pos), true)
        main.postDelayed(follow, SUITE)
    }
    /** Trois nouvelles positions au plus, une toutes les 5 minutes : chaque SMS coûte du crédit. */
    private val follow = object : Runnable {
        override fun run() { if (etat.phase != Phase.ALERTE) return; sendPlace(); if (updates < 3) main.postDelayed(this, SUITE) }
    }
    private fun sendPlace() { val p = pos ?: return; if (p == sentPos || updates >= 3) return; sentPos = p; updates++; send(Regles.suite(set.nom, p), false) }

    private fun send(text: String, important: Boolean) { set.proches.forEachIndexed { k, p -> sms(this, p, text, k, important, 0) } }
    private val smsDone = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val who = i.getStringExtra("nom").orEmpty(); val tel = i.getStringExtra("tel").orEmpty(); val essai = i.getIntExtra("essai", 0); val important = i.getBooleanExtra("important", false)
            if (resultCode == Activity.RESULT_OK) { note("SMS parti vers $who."); if (important) update(etat.copy(sent = etat.sent + 1)); return }
            note("SMS non parti vers $who (code $resultCode).")
            if (essai < 3 && etat.phase == Phase.ALERTE) { main.postDelayed({ if (etat.phase == Phase.ALERTE) sms(this@SortieService, Proche(who, tel), i.getStringExtra("texte").orEmpty(), i.getIntExtra("rang", 0), important, essai + 1) }, 20_000) }
            else if (important) update(etat.copy(failed = etat.failed + 1))
        }
    }

    // ------------------------------------------------------------------ notification
    private fun update(e: Etat) { etat = e; onChange?.invoke(); if (e.running) getSystemService(NotificationManager::class.java).notify(2, notification()) }
    private fun action(name: String, code: Int) = PendingIntent.getService(this, code, Intent(this, SortieService::class.java).setAction(name), PendingIntent.FLAG_IMMUTABLE)
    private fun notification(): Notification {
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel("sortie", "Mode Sortie", NotificationManager.IMPORTANCE_DEFAULT).apply { setSound(null, null); enableVibration(false) })
        val open = PendingIntent.getActivity(this, 10, Intent(this, SortieActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val e = etat
        val b = NotificationCompat.Builder(this, "sortie").setSmallIcon(R.drawable.ic_micro).setColor(getColor(if (e.phase == Phase.CALME) R.color.vert else R.color.rouge))
            .setOngoing(true).setSilent(true).setContentIntent(open).setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        when (e.phase) {
            Phase.CALME -> b.setContentTitle("Mode Sortie : enregistrement en cours").setContentText(e.warning ?: "En danger ? Touche Alerter ou dis ta phrase.").setWhen(e.since).setUsesChronometer(true).addAction(0, "Alerter mes proches", action(ALERTER, 11))
            Phase.COMPTE -> b.setContentTitle("Alerte dans $DELAI secondes").setContentText("Touche Annuler si c'est une erreur.").setWhen(e.until).setUsesChronometer(true).setChronometerCountDown(true).addAction(0, "Annuler", action(ANNULER, 12))
            Phase.ALERTE -> b.setContentTitle("Alerte en cours").setContentText(resume(e)).addAction(0, "Je vais bien", action(RASSURER, 13))
        }
        return b.build()
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        recording = false; recorder?.join(4000)
        try { getSystemService(LocationManager::class.java).removeUpdates(gps) } catch (_: Exception) { }
        try { unregisterReceiver(smsDone) } catch (_: IllegalArgumentException) { }
        lock?.let { if (it.isHeld) it.release() }
        etat = Etat(); onChange?.invoke()
        super.onDestroy()
    }

    companion object {
        const val DEMARRER = "demarrer"; const val ALERTER = "alerter"; const val ANNULER = "annuler"; const val RASSURER = "rassurer"; const val ARRETER = "arreter"
        const val SMS_PARTI = "com.miniyi.finpilot.SMS_PARTI"
        const val DELAI = 10
        private const val SUITE = 5 * 60_000L
        @Volatile var etat = Etat(); private set
        var onChange: (() -> Unit)? = null
        fun dossier(c: Context) = File(c.filesDir, "sorties")
        fun resume(e: Etat) = when { e.failed > 0 && e.sent == 0 -> "Aucun SMS n'est parti. Vérifie ton crédit et le réseau."; e.failed > 0 -> "${e.sent} SMS partis, ${e.failed} non partis."; e.sent > 0 -> "${e.sent} proche${if (e.sent > 1) "s" else ""} prévenu${if (e.sent > 1) "s" else ""}."; else -> "Envoi des SMS…" }

        /** Envoie un SMS avec la carte SIM choisie pour les SMS. Le résultat revient par SMS_PARTI. */
        fun sms(c: Context, p: Proche, text: String, rank: Int, important: Boolean, retry: Int) {
            val back = Intent(SMS_PARTI).setPackage(c.packageName).putExtra("nom", p.nom).putExtra("tel", p.tel).putExtra("texte", text).putExtra("rang", rank).putExtra("essai", retry).putExtra("important", important)
            fun done(k: Int) = PendingIntent.getBroadcast(c, text.hashCode() * 31 + rank * 100 + k + retry * 10, back, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            try {
                @Suppress("DEPRECATION") val m = if (Build.VERSION.SDK_INT >= 31) c.getSystemService(SmsManager::class.java) else SmsManager.getDefault()
                val parts = m.divideMessage(text)
                // Le résultat de la dernière partie vaut pour tout le message.
                m.sendMultipartTextMessage(p.tel, null, parts, ArrayList(List(parts.size) { if (it == parts.size - 1) done(it) else null }), null)
            } catch (_: Exception) { try { done(0).send(SmsManager.RESULT_ERROR_GENERIC_FAILURE) } catch (_: PendingIntent.CanceledException) { } }
        }
    }
}
