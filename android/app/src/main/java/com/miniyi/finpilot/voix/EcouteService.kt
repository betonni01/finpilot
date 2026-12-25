package com.miniyi.finpilot.voix

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.miniyi.finpilot.MainActivity
import com.miniyi.finpilot.R

/** Garde le micro et la page en vie pendant un mode de Pito, écran éteint. Une notification le montre toujours. */
class EcouteService : Service() {
    private var lock: PowerManager.WakeLock? = null
    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(i: Intent?, flags: Int, startId: Int): Int {
        if (i?.action == ARRETER) { stopSelf(); onStopAsked?.invoke(); return START_NOT_STICKY }
        try {
            ServiceCompat.startForeground(this, 1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } catch (_: Exception) { stopSelf(); return START_NOT_STICKY }
        if (lock == null) lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "finpilot:ecoute").apply { acquire(12 * 3600_000L) }
        running = true
        Modele.get(this) {} // prêt avant que l'écran s'éteigne
        return START_NOT_STICKY
    }
    private fun notification(): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("ecoute", "Pito écoute", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 2, Intent(this, EcouteService::class.java).setAction(ARRETER), PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, "ecoute").setSmallIcon(R.drawable.ic_micro).setColor(getColor(R.color.vert))
            .setContentTitle("Pito écoute").setContentText("Le micro est ouvert, même écran éteint.")
            .setOngoing(true).setSilent(true).setContentIntent(open).setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE).addAction(0, "Arrêter", stop).build()
    }
    /** L'appli est retirée de l'écran des applis récentes : la page n'existe plus, le micro se ferme. */
    override fun onTaskRemoved(i: Intent?) { stopSelf() }
    override fun onDestroy() { running = false; lock?.let { if (it.isHeld) it.release() }; lock = null; super.onDestroy() }

    companion object {
        private const val ARRETER = "arreter"
        @Volatile var running = false; private set
        var onStopAsked: (() -> Unit)? = null
        private val main = Handler(Looper.getMainLooper())
        private var pending: Runnable? = null
        fun start(c: Context) {
            pending?.let { main.removeCallbacks(it) }; pending = null
            if (!running) { running = true; c.startService(Intent(c, EcouteService::class.java)) }
        }
        /** Changer de mode à la voix arrête puis relance l'écoute : écran éteint, Android refuserait de rouvrir le micro. */
        fun stopSoon(c: Context) {
            if (!running || pending != null) return
            val app = c.applicationContext
            pending = Runnable { pending = null; stop(app) }.also { main.postDelayed(it, 3000) }
        }
        fun stop(c: Context) { pending?.let { main.removeCallbacks(it) }; pending = null; running = false; c.applicationContext.stopService(Intent(c, EcouteService::class.java)) }
    }
}
