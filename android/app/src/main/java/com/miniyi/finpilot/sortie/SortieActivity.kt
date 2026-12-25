package com.miniyi.finpilot.sortie

import android.Manifest
import android.app.AlertDialog
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.miniyi.finpilot.R
import java.io.File
import java.text.SimpleDateFormat
import java.util.Locale

/** L'écran du mode Sortie : démarrer, alerter, choisir ses proches, retrouver ses enregistrements. */
class SortieActivity : ComponentActivity() {
    private lateinit var set: Reglages
    private lateinit var page: LinearLayout
    private val tick = Handler(Looper.getMainLooper())
    private var after: (() -> Unit)? = null
    private val permission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { after?.invoke(); after = null; draw() }
    private var unlocked: (() -> Unit)? = null
    private val unlock = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { if (it.resultCode == RESULT_OK) unlocked?.invoke(); unlocked = null }
    private var player: MediaPlayer? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        enableEdgeToEdge()
        set = Reglages(this)
        page = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { setBackgroundColor(getColor(R.color.fond)); isFillViewport = true; clipToPadding = false; addView(page) }
        setContentView(scroll)
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { v, i ->
            val s = i.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(s.left + dp(20), s.top + dp(12), s.right + dp(20), s.bottom + dp(24)); WindowInsetsCompat.CONSUMED
        }
    }
    override fun onStart() { super.onStart(); SortieService.onChange = { runOnUiThread { draw() } }; ContextCompat.registerReceiver(this, tested, IntentFilter(SortieService.SMS_PARTI), ContextCompat.RECEIVER_NOT_EXPORTED); draw() }
    override fun onStop() { SortieService.onChange = null; unregisterReceiver(tested); player?.release(); player = null; tick.removeCallbacksAndMessages(null); super.onStop() }

    // ------------------------------------------------------------------ dessin
    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun text(t: String, size: Float = 16f, color: Int = R.color.texte, bold: Boolean = false) = TextView(this).apply { text = t; textSize = size; setTextColor(getColor(color)); if (bold) typeface = Typeface.DEFAULT_BOLD; setLineSpacing(0f, 1.15f) }
    private fun round(color: Int, r: Int) = GradientDrawable().apply { setColor(getColor(color)); cornerRadius = dp(r).toFloat() }
    private fun button(t: String, color: Int? = null, tall: Boolean = false, f: () -> Unit) = Button(this).apply {
        text = t; isAllCaps = false; textSize = if (tall) 19f else 16f; stateListAnimator = null; minHeight = dp(if (tall) 76 else 52)
        background = round(color ?: R.color.fond, 18); setTextColor(getColor(if (color == null) R.color.texte else android.R.color.white)); if (tall || color != null) typeface = Typeface.DEFAULT_BOLD
        setOnClickListener { f() }
    }
    private fun LinearLayout.put(v: View, top: Int = 12) = addView(v, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(top) })
    private fun card(title: String?, fill: LinearLayout.() -> Unit) = page.put(LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; background = round(R.color.carte, 24); setPadding(dp(18), dp(16), dp(18), dp(18))
        if (title != null) addView(text(title, 18f, bold = true)); fill()
    }, 16)
    private fun ask(action: String) = startService(Intent(this, SortieService::class.java).setAction(action))

    private fun draw() {
        if (isDestroyed) return
        tick.removeCallbacksAndMessages(null); page.removeAllViews()
        val e = SortieService.etat
        page.addView(text("Mode Sortie", 28f, bold = true))
        page.put(text("Ton téléphone enregistre ce qui se passe autour de toi et peut prévenir tes proches par SMS.", color = R.color.discret), 4)
        if (e.running) running(e) else idle()
        if (!e.running) { people(); phrase(); records(); limits() }
    }

    private fun running(e: Etat) = card(null) {
        val time = text("", 34f, bold = true); addView(time)
        fun clock() {
            val s = if (e.phase == Phase.COMPTE) maxOf(0, (e.until - System.currentTimeMillis() + 999) / 1000) else (System.currentTimeMillis() - e.since) / 1000
            time.text = if (e.phase == Phase.COMPTE) "$s s" else String.format(Locale.FRANCE, "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60)
            tick.postDelayed({ clock() }, 500)
        }
        clock()
        when (e.phase) {
            Phase.CALME -> {
                put(text("J'enregistre, même écran éteint. En danger, touche le bouton rouge ou dis « ${set.phrase} »."), 6)
                put(button("Alerter mes proches", R.color.rouge, true) { ask(SortieService.ALERTER) }, 16)
                put(button("Terminer la sortie") { ask(SortieService.ARRETER) })
            }
            Phase.COMPTE -> { put(text("L'alerte part à la fin du compte."), 6); put(button("Annuler", R.color.vert, true) { ask(SortieService.ANNULER) }, 16) }
            Phase.ALERTE -> { put(text(SortieService.resume(e)), 6); put(button("Je vais bien", R.color.vert, true) { ask(SortieService.RASSURER) }, 16) }
        }
        e.warning?.let { put(text(it, color = R.color.rouge, bold = true)) }
    }

    private fun idle() = card(null) {
        val ready = set.proches.isNotEmpty()
        addView(text(if (ready) "Prêt. ${set.proches.joinToString { it.nom }} ${if (set.proches.size > 1) "seront prévenus" else "sera prévenu(e)"} en cas d'alerte." else "Ajoute d'abord au moins un proche à prévenir."))
        put(if (ready) button("Démarrer", R.color.vert, true) { start() } else button("Ajouter un proche", R.color.vert, true) { edit(null) }, 16)
    }
    private fun granted(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED
    private fun need(list: List<String>, then: () -> Unit) { val miss = list.filter { !granted(it) }; if (miss.isEmpty()) then() else { after = then; permission.launch(miss.toTypedArray()) } }
    private fun start() {
        val ask = mutableListOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.SEND_SMS)
        if (Build.VERSION.SDK_INT >= 33) ask += Manifest.permission.POST_NOTIFICATIONS
        need(ask) {
            when {
                !granted(Manifest.permission.RECORD_AUDIO) -> refused("Sans le micro, je ne peux ni enregistrer ni entendre ta phrase d'alerte.")
                !granted(Manifest.permission.SEND_SMS) -> refused("Sans l'autorisation SMS, tes proches ne recevront rien. Si Android la bloque : Paramètres de l'appli, trois points en haut, « Autoriser les paramètres restreints ».")
                !granted(Manifest.permission.ACCESS_COARSE_LOCATION) -> dialog("Sans ta position", "Tes proches recevront l'alerte, mais sans savoir où tu es.").setPositiveButton("Démarrer quand même") { _, _ -> ask(SortieService.DEMARRER) }.setNegativeButton("Autoriser") { _, _ -> appSettings() }.show()
                else -> ask(SortieService.DEMARRER)
            }
        }
    }
    private fun dialog(t: String, m: String) = AlertDialog.Builder(this).setTitle(t).setMessage(m)
    private fun appSettings() = startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    private fun refused(m: String) { dialog("Autorisation nécessaire", m).setPositiveButton("Ouvrir les paramètres") { _, _ -> appSettings() }.setNegativeButton("Plus tard", null).show() }

    // ------------------------------------------------------------------ proches
    private fun people() = card("Proches à prévenir") {
        set.proches.forEach { p -> put(button("${p.nom}  ·  ${p.tel}") { edit(p) }) }
        if (set.proches.size < 3) put(button("Ajouter un proche") { edit(null) })
        if (set.proches.isNotEmpty()) {
            put(button(if (set.nom.isEmpty()) "Ton nom dans les SMS : à remplir" else "Ton nom dans les SMS : ${set.nom}") { askText("Ton nom", "Tes proches verront ce nom dans l'alerte.", set.nom) { set.nom = it; true } })
            put(button("Envoyer un SMS d'essai") {
                dialog("SMS d'essai", "${set.proches.joinToString { it.nom }} ${if (set.proches.size > 1) "recevront chacun" else "recevra"} un SMS disant que c'est un essai. Il est payé par ton crédit.").setPositiveButton("Envoyer") { _, _ ->
                    need(listOf(Manifest.permission.SEND_SMS)) { if (granted(Manifest.permission.SEND_SMS)) set.proches.forEachIndexed { k, p -> SortieService.sms(this@SortieActivity, p, Regles.essai(set.nom), k, false, 9) } else refused("Sans l'autorisation SMS, tes proches ne recevront rien.") }
                }.setNegativeButton("Annuler", null).show()
            })
        }
    }
    private val tested = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) { if (i.getIntExtra("essai", 0) == 9) toast(if (resultCode == RESULT_OK) "SMS parti vers ${i.getStringExtra("nom")}." else "Le SMS vers ${i.getStringExtra("nom")} n'est pas parti. Vérifie ton crédit et la carte SIM choisie pour les SMS.") }
    }
    private fun toast(t: String) = Toast.makeText(this, t, Toast.LENGTH_LONG).show()
    private fun input(hint: String, value: String, type: Int) = EditText(this).apply { this.hint = hint; setText(value); inputType = type; setSelection(text.length) }
    private fun form(vararg v: View) = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(22), dp(8), dp(22), 0); v.forEach { put(it, 8) } }
    private fun edit(old: Proche?) {
        val nom = input("Nom", old?.nom.orEmpty(), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
        val tel = input("Téléphone (ex. 01 97 00 00 00)", old?.tel.orEmpty(), InputType.TYPE_CLASS_PHONE)
        val d = AlertDialog.Builder(this).setTitle(if (old == null) "Ajouter un proche" else "Modifier").setView(form(nom, tel)).setPositiveButton("Enregistrer", null).setNegativeButton("Annuler", null)
        if (old != null) d.setNeutralButton("Retirer") { _, _ -> set.proches -= old; draw() }
        val shown = d.show()
        shown.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val n = Regles.numero(tel.text.toString())
            if (nom.text.isBlank()) { nom.error = "Écris son nom"; return@setOnClickListener }
            if (n == null) { tel.error = "Numéro incomplet. Hors du Bénin, commence par + et l'indicatif."; return@setOnClickListener }
            val p = Proche(nom.text.toString().trim(), n)
            set.proches = if (old == null) set.proches + p else set.proches.map { if (it == old) p else it }
            shown.dismiss(); draw()
        }
    }
    private fun askText(title: String, message: String, value: String, ok: (String) -> Boolean) {
        val f = input("", value, InputType.TYPE_CLASS_TEXT)
        val d = AlertDialog.Builder(this).setTitle(title).setMessage(message).setView(form(f)).setPositiveButton("Enregistrer", null).setNegativeButton("Annuler", null).show()
        d.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener { if (ok(f.text.toString())) { d.dismiss(); draw() } else f.error = "Au moins trois mots, pour ne pas partir par erreur." }
    }
    private fun phrase() = card("Phrase d'alerte") {
        addView(text("Dis-la et l'alerte part après ${SortieService.DELAI} secondes. Choisis une phrase banale si tu veux rester discret, par exemple « j'ai oublié le pain à la maison ».", color = R.color.discret))
        put(button("« ${set.phrase} »") { askText("Phrase d'alerte", "Au moins trois mots français courants, que tu ne dis pas tous les jours.", set.phrase) { if (Regles.phraseOk(it)) { set.phrase = it; true } else false } })
    }

    // ------------------------------------------------------------------ enregistrements
    /** Écouter, partager ou supprimer demande le code du téléphone : quelqu'un d'autre ne peut pas effacer. */
    private fun guarded(then: () -> Unit) {
        val k = getSystemService(KeyguardManager::class.java)
        @Suppress("DEPRECATION") val i = if (k.isDeviceSecure) k.createConfirmDeviceCredentialIntent("Tes enregistrements", "Confirme que c'est toi") else null
        if (i == null) then() else { unlocked = then; unlock.launch(i) }
    }
    private fun records() {
        val all = SortieService.dossier(this).listFiles()?.filter { it.isDirectory }?.sortedByDescending { it.name }.orEmpty()
        if (all.isEmpty()) return
        card("Mes sorties") {
            for (d in all) {
                val at = try { SimpleDateFormat("EEEE d MMMM, HH:mm", Locale.FRANCE).format(SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).parse(d.name)!!) } catch (_: Exception) { d.name }
                val mb = d.listFiles().orEmpty().sumOf { it.length() } / 1_000_000.0
                put(button("$at  ·  ${String.format(Locale.FRANCE, "%.1f Mo", mb)}") { guarded { menu(d, at) } })
            }
        }
    }
    private fun menu(d: File, title: String) {
        val sounds = d.listFiles { f -> f.name.endsWith(".aac") }.orEmpty().sortedBy { it.name }
        val fiche = File(d, Enregistreur.FICHE)
        AlertDialog.Builder(this).setTitle(title).setItems(arrayOf("Écouter", "Lire la fiche", "Partager", "Supprimer")) { _, k ->
            when (k) {
                0 -> if (sounds.isEmpty()) toast("Aucun son dans cette sortie.") else play(sounds, 0)
                1 -> dialog("Fiche", if (fiche.exists()) fiche.readText() else "Vide").setPositiveButton("Fermer", null).show()
                2 -> {
                    val uris = ArrayList((sounds + fiche).filter { it.exists() }.map { FileProvider.getUriForFile(this, "$packageName.fichiers", it) })
                    startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND_MULTIPLE).setType("*/*").putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), "Partager"))
                }
                3 -> dialog("Supprimer cet enregistrement ?", "Il ne pourra pas être récupéré.").setPositiveButton("Supprimer") { _, _ -> d.deleteRecursively(); draw() }.setNegativeButton("Garder", null).show()
            }
        }.show()
    }
    private fun play(list: List<File>, k: Int) {
        player?.release(); player = null
        try {
            val p = MediaPlayer().apply { setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()); setDataSource(list[k].path); prepare(); start() }
            player = p
            val d = AlertDialog.Builder(this).setTitle("Écoute").setMessage("Partie ${k + 1} sur ${list.size}").setPositiveButton("Arrêter") { _, _ -> p.release(); if (player === p) player = null }.setCancelable(false).show()
            p.setOnCompletionListener { d.dismiss(); if (k + 1 < list.size) play(list, k + 1) else { p.release(); player = null } }
        } catch (_: Exception) { toast("Ce son ne peut pas être lu.") }
    }

    private fun limits() = card("À savoir") {
        addView(text("Les SMS sont payés par ton crédit : une alerte peut en envoyer jusqu'à cinq par proche, et un message long compte pour deux ou trois.\n\nLes enregistrements restent sur ce téléphone. Partage-les vite après un incident : si le téléphone est volé, ils partent avec lui.\n\nEnregistrer quelqu'un sans le prévenir peut être interdit. Demande conseil avant de t'en servir comme preuve.\n\nFinPilot ne prévient pas la police : appelle-la toi-même dès que tu peux.", 15f, R.color.discret))
        put(button("Le téléphone coupe l'enregistrement ?") { dialog("Batterie", "Dans la liste qui s'ouvre, cherche FinPilot et choisis « Non optimisé » ou « Sans restriction ».").setPositiveButton("Ouvrir") { _, _ -> startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }.setNegativeButton("Fermer", null).show() })
    }
}
