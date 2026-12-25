package com.miniyi.finpilot

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.miniyi.finpilot.sortie.SortieActivity
import com.miniyi.finpilot.voix.Dictee
import com.miniyi.finpilot.voix.EcouteService
import com.miniyi.finpilot.voix.Lecture
import org.json.JSONObject
import java.io.File

/** Affiche le site FinPilot et lui prête le micro, la voix et les fichiers du téléphone (voir assets/shell.js). */
class MainActivity : ComponentActivity() {
    private lateinit var root: FrameLayout
    internal lateinit var web: WebView
    private lateinit var offline: View
    private lateinit var dictee: Dictee
    private lateinit var lecture: Lecture
    private var port: JavaScriptReplyProxy? = null
    private var picker: ValueCallback<Array<Uri>>? = null

    private var afterPermission: ((Boolean) -> Unit)? = null
    private val permission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val f = afterPermission; afterPermission = null
        f?.invoke(granted(Manifest.permission.RECORD_AUDIO))
    }
    private val files = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        picker?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r.resultCode, r.data)); picker = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        root = FrameLayout(this).apply { setBackgroundColor(getColor(R.color.fond)) }
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, i ->
            val b = i.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(b.left, b.top, b.right, b.bottom); WindowInsetsCompat.CONSUMED
        }
        lecture = Lecture(this) { send(it) }
        dictee = Dictee(this) { send(it) }
        EcouteService.onStopAsked = { dictee.pause(); send(JSONObject().put("t", "mode.stop")) }
        offline = offlineView()
        buildWeb()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (web.canGoBack()) web.goBack() else moveTaskToBack(true) }
        })
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun buildWeb() {
        web = Page(this)
        web.setBackgroundColor(getColor(R.color.fond))
        web.settings.apply {
            javaScriptEnabled = true; domStorageEnabled = true; mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false; allowContentAccess = false; setSupportMultipleWindows(false)
        }
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        // Le pont n'existe que pour le site FinPilot, jamais pour une autre adresse.
        val site = setOf(SITE)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addWebMessageListener(web, "FinPilotPont", site) { _, message, _, mainFrame, reply ->
                if (mainFrame) { port = reply; message.data?.let { receive(JSONObject(it)) } }
            }
            val js = assets.open("shell.js").bufferedReader().use { it.readText() }.replace("__VERSION__", BuildConfig.VERSION_NAME)
            WebViewCompat.addDocumentStartJavaScript(web, js, site)
        } else {
            Toast.makeText(this, "Mets à jour « Android System WebView » dans le Play Store pour parler à Pito.", Toast.LENGTH_LONG).show()
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val u = request.url
                if (u.scheme == "https" && u.host == Uri.parse(SITE).host) return false
                if (request.isForMainFrame && u.scheme in setOf("https", "http", "tel", "mailto", "sms", "whatsapp")) {
                    try { startActivity(Intent(if (u.scheme == "tel") Intent.ACTION_DIAL else Intent.ACTION_VIEW, u)) }
                    catch (_: ActivityNotFoundException) { toast("Aucune appli ne peut ouvrir ce lien.") }
                }
                return true
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) offline.visibility = View.VISIBLE
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                dictee.close(); EcouteService.stop(this@MainActivity); port = null
                root.removeAllViews(); view.destroy(); buildWeb()
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                val audio = request.resources.filter { it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }.toTypedArray()
                if (request.origin.host != Uri.parse(SITE).host || audio.isEmpty()) { request.deny(); return }
                withMic { ok -> if (ok) request.grant(audio) else request.deny() }
            }
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                picker?.onReceiveValue(null); picker = callback
                return try { files.launch(params.createIntent()); true } catch (_: ActivityNotFoundException) { picker = null; false }
            }
        }
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(offline, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        web.loadUrl("$SITE/")
    }

    /** Sans Internet, le site s'ouvre depuis sa copie gardée ; cet écran ne sert qu'avant la toute première ouverture. */
    private fun offlineView() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; visibility = View.GONE
        setBackgroundColor(getColor(R.color.fond)); val p = (32 * resources.displayMetrics.density).toInt(); setPadding(p, p, p, p)
        addView(TextView(context).apply { text = "FinPilot a besoin d'Internet pour s'ouvrir la première fois."; textSize = 18f; gravity = Gravity.CENTER; setTextColor(getColor(R.color.texte)) })
        addView(Button(context).apply { text = "Réessayer"; setOnClickListener { offline.visibility = View.GONE; web.loadUrl("$SITE/") } })
    }

    // ------------------------------------------------------------------ messages du site
    private fun receive(m: JSONObject) {
        val id = m.optInt("id")
        when (m.getString("t")) {
            "hello" -> { dictee.close(); lecture.cancel(); lecture.announce() }
            "stt.start" -> withMic { ok -> if (ok) dictee.start(id) else { send(JSONObject().put("t", "stt.error").put("id", id).put("error", "not-allowed")); send(JSONObject().put("t", "stt.end").put("id", id)) } }
            "stt.stop" -> dictee.stop(id)
            "stt.abort" -> dictee.abort(id)
            "mode" -> if (m.getBoolean("on")) withMic { ok -> if (ok && shown) EcouteService.start(this) } else EcouteService.stopSoon(this)
            "tts.speak" -> lecture.speak(id, m.getString("text"), m.optDouble("rate", 1.0).toFloat(), m.optDouble("pitch", 1.0).toFloat(), m.optString("voice"))
            "tts.cancel" -> lecture.cancel()
            "save", "open" -> save(m.getString("name"), m.optString("mime"), Base64.decode(m.getString("data"), Base64.DEFAULT), m.getString("t") == "open")
            "print" -> (getSystemService(PRINT_SERVICE) as PrintManager).print("FinPilot", web.createPrintDocumentAdapter("FinPilot"), PrintAttributes.Builder().build())
            "sortie" -> startActivity(Intent(this, SortieActivity::class.java))
        }
    }
    private fun send(m: JSONObject) { runOnUiThread { try { port?.postMessage(m.toString()) } catch (_: IllegalStateException) { /* page fermée */ } } }

    private fun granted(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED
    private fun withMic(then: (Boolean) -> Unit) {
        if (granted(Manifest.permission.RECORD_AUDIO)) { then(true); return }
        val waiting = afterPermission
        if (waiting != null) { afterPermission = { waiting(it); then(it) }; return }
        afterPermission = then
        val ask = mutableListOf(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 33) ask += Manifest.permission.POST_NOTIFICATIONS
        permission.launch(ask.toTypedArray())
    }

    private fun save(name: String, mime: String, data: ByteArray, open: Boolean) {
        val clean = name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trim('.', ' ').ifEmpty { "document" }
        val type = mime.substringBefore(';').ifEmpty { "application/octet-stream" }
        try {
            val uri: Uri?
            if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, clean); put(MediaStore.Downloads.MIME_TYPE, type) }
                uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v)
                contentResolver.openOutputStream(uri!!)!!.use { it.write(data) }
            } else {
                if (!granted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
                    afterPermission = { if (granted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) save(name, mime, data, open) }
                    permission.launch(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE)); return
                }
                @Suppress("DEPRECATION") val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                dir.mkdirs(); File(dir, clean).writeBytes(data); uri = null
            }
            toast("« $clean » est dans Téléchargements.")
            if (open && uri != null) startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        } catch (_: ActivityNotFoundException) { /* rangé, mais aucune appli pour l'ouvrir */
        } catch (_: Exception) { toast("Le fichier n'a pas pu être enregistré.") }
    }
    private fun toast(t: String) = Toast.makeText(this, t, Toast.LENGTH_LONG).show()

    internal fun etatDictee() = dictee.toString()
    private var shown = false
    override fun onStart() { super.onStart(); shown = true; dictee.visible(true) }
    override fun onStop() { shown = false; dictee.visible(false); super.onStop() }
    override fun onDestroy() {
        EcouteService.onStopAsked = null; EcouteService.stop(this)
        dictee.close(); lecture.close(); web.destroy(); super.onDestroy()
    }

    /** Pendant un mode d'écoute, la page doit se croire à l'écran : sinon elle ralentit et coupe le micro. */
    private class Page(a: Activity) : WebView(a) {
        override fun onWindowVisibilityChanged(visibility: Int) {
            super.onWindowVisibilityChanged(if (EcouteService.running) View.VISIBLE else visibility)
        }
    }

    companion object { const val SITE = "https://finpilot-pilotage.web.app" }
}
