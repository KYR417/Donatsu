package dev.animeapp

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.webkit.ConsoleMessage
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var pages: FrameLayout
    private lateinit var playerPage: View
    private lateinit var bottomNav: BottomNav
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null

    /** Opens Android's file picker when ttsu asks for files (Import Files). */
    private val pickFiles =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = pendingFileCallback ?: return@registerForActivityResult
            pendingFileCallback = null

            val data = result.data
            val uris: Array<Uri>? = if (result.resultCode == RESULT_OK && data != null) {
                val clip = data.clipData
                if (clip != null) {
                    Array(clip.itemCount) { clip.getItemAt(it).uri }
                } else {
                    data.data?.let { arrayOf(it) }
                }
            } else {
                null
            }
            callback.onReceiveValue(uris)
        }

    /** AnkiDroid requests run here, one at a time, off the UI thread. */
    private val ankiExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private val ankiBridge by lazy { AnkiBridge(applicationContext, ::requestAnkiPermissionBlocking) }
    private var pendingAnkiPermission: CompletableFuture<Boolean>? = null

    /** Android's "Allow AnimeApp to access AnkiDroid?" dialog. */
    private val askAnkiPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            pendingAnkiPermission?.complete(granted)
            pendingAnkiPermission = null
        }

    /** Called from [ankiExecutor]: shows the permission dialog and waits for the answer. */
    private fun requestAnkiPermissionBlocking(): Boolean {
        val answer = CompletableFuture<Boolean>()
        runOnUiThread {
            val pending = pendingAnkiPermission
            if (pending != null) {
                pending.thenAccept { answer.complete(it) }
            } else {
                pendingAnkiPermission = answer
                askAnkiPermission.launch(AnkiBridge.ANKI_PERMISSION)
            }
        }
        return try {
            answer.get(5, TimeUnit.MINUTES)
        } catch (_: Exception) {
            false
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Light status-bar icons on the black bars around the reader.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )

        val isDebuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        WebView.setWebContentsDebuggingEnabled(isDebuggable)

        val ttsuServer = LocalAssetServer(
            assets, LocalAssetServer.TTSU_HOST, "ttsu", spaFallback = true, allowCrossOrigin = false,
        )
        val yomitanServer = LocalAssetServer(
            assets, LocalAssetServer.YOMITAN_HOST, "yomitan", spaFallback = false, allowCrossOrigin = true,
        )
        val ourHosts = setOf(ttsuServer.host, yomitanServer.host)
        val ourOrigins = setOf(ttsuServer.origin, yomitanServer.origin)

        val downloadsScript = readAsset("animeapp/downloads.js")
        // Stand-in for the browser-extension system, so Yomitan can run in this WebView.
        val yomitanShim = readAsset("animeapp/yomitan-shim.js")
            .replace("__ANIMEAPP_YOMITAN_ORIGIN__", yomitanServer.origin)
            .replace("__ANIMEAPP_TTSU_ORIGIN__", ttsuServer.origin)
            .replace("__ANIMEAPP_YOMITAN_MANIFEST__", readAsset("yomitan/manifest.json"))

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.mediaPlaybackRequiresUserGesture = false

            // Export / backup files from ttsu are saved through this bridge.
            addJavascriptInterface(DownloadBridge(applicationContext), DownloadBridge.JS_NAME)

            val hasStartScripts = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
            if (hasStartScripts) {
                WebViewCompat.addDocumentStartJavaScript(this, downloadsScript, ourOrigins)
                // Must run before any Yomitan code, in every frame of both origins.
                WebViewCompat.addDocumentStartJavaScript(this, yomitanShim, ourOrigins)
            } else {
                Log.w(TAG, "This WebView is too old for Yomitan (no document-start scripts)")
            }

            // Yomitan adds cards to AnkiDroid through this channel (only our own pages can use it).
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                WebViewCompat.addWebMessageListener(this, "AnimeAppAnki", ourOrigins) { _, message, _, _, replyProxy ->
                    val request = message.data?.let { runCatching { JSONObject(it) }.getOrNull() }
                        ?: return@addWebMessageListener
                    val id = request.opt("id")
                    val body = request.optString("body")
                    ankiExecutor.execute {
                        val response = ankiBridge.handle(body)
                        val reply = JSONObject().put("id", id).put("response", response).toString()
                        runOnUiThread { replyProxy.postMessage(reply) }
                    }
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? =
                    ttsuServer.handle(request.url) ?: yomitanServer.handle(request.url)

                override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                    updateBottomNav()
                }

                override fun onPageFinished(view: WebView, url: String) {
                    // Older WebViews: add the script once the page has loaded.
                    if (!hasStartScripts && Uri.parse(url).host in ourHosts) {
                        view.evaluateJavascript(downloadsScript, null)
                    }
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest,
                ): Boolean {
                    if (request.url.host in ourHosts) return false
                    // Links to other websites open in the phone's normal browser.
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, request.url))
                    } catch (_: ActivityNotFoundException) {
                    }
                    return true
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                    if (isDebuggable) {
                        Log.d(
                            "WebConsole",
                            "${message.messageLevel()} ${message.sourceId()}:${message.lineNumber()} ${message.message()}",
                        )
                    }
                    return true
                }

                override fun onShowFileChooser(
                    view: WebView,
                    callback: ValueCallback<Array<Uri>>,
                    params: FileChooserParams,
                ): Boolean {
                    pendingFileCallback?.onReceiveValue(null)
                    pendingFileCallback = callback

                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                        putExtra(
                            Intent.EXTRA_ALLOW_MULTIPLE,
                            params.mode == FileChooserParams.MODE_OPEN_MULTIPLE,
                        )
                    }
                    return try {
                        pickFiles.launch(intent)
                        true
                    } catch (_: ActivityNotFoundException) {
                        pendingFileCallback = null
                        false
                    }
                }
            }
        }

        // Keep ttsu's content out from under the status bar / navigation bar.
        // (A WebView ignores its own padding, so the padding goes on a container.)
        // Main screen: the pages on top, the Player / Reader bar at the bottom.
        playerPage = BottomNav.playerPlaceholder(this).apply { visibility = View.GONE }
        pages = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(webView)
            addView(playerPage)
        }
        bottomNav = BottomNav(this, ::showPage)
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.BLACK)
            addView(pages, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(bottomNav.view, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        ViewCompat.setOnApplyWindowInsetsListener(container) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        setContentView(container)
        updateBottomNav()

        // The phone's Back button: Player → Reader, then back inside ttsu, then leave the app.
        onBackPressedDispatcher.addCallback(this) {
            if (bottomNav.selected == AppPage.PLAYER) {
                showPage(AppPage.READER)
            } else if (webView.canGoBack()) {
                webView.goBack()
            } else {
                isEnabled = false
                onBackPressedDispatcher.onBackPressed()
                isEnabled = true
            }
        }

        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            webView.loadUrl(startUrl(intent, ourHosts) ?: "${ttsuServer.origin}/manage")
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val ourHosts = setOf(LocalAssetServer.TTSU_HOST, LocalAssetServer.YOMITAN_HOST)
        startUrl(intent, ourHosts)?.let { webView.loadUrl(it) }
    }

    /** Optional start page (only our own local pages), e.g. Yomitan's settings. */
    private fun startUrl(intent: Intent?, ourHosts: Set<String>): String? {
        val url = intent?.getStringExtra(EXTRA_URL) ?: return null
        return url.takeIf { Uri.parse(it).let { u -> u.scheme == "https" && u.host in ourHosts } }
    }

    /** The bar shows on the book list and the Player page, not while reading or in Settings. */
    private fun updateBottomNav() {
        if (!::bottomNav.isInitialized) return
        val uri = webView.url?.let(Uri::parse)
        val path = uri?.path?.trimEnd('/') ?: ""
        val onBookList = uri == null || (uri.host == LocalAssetServer.TTSU_HOST && (path == "/manage" || path.isEmpty()))
        bottomNav.view.visibility =
            if (onBookList || bottomNav.selected == AppPage.PLAYER) View.VISIBLE else View.GONE
    }

    /** Slides to [page]: Player comes in from the left, Reader from the right. */
    private fun showPage(page: AppPage) {
        if (page == bottomNav.selected) return
        bottomNav.select(page)
        val (incoming, outgoing) = if (page == AppPage.PLAYER) playerPage to webView else webView to playerPage
        val width = pages.width.toFloat()
        val from = if (page == AppPage.PLAYER) -width else width
        outgoing.animate().cancel()
        incoming.animate().cancel()
        incoming.translationX = from
        incoming.visibility = View.VISIBLE
        incoming.animate().translationX(0f).setDuration(SLIDE_MS)
            .setInterpolator(DecelerateInterpolator()).withEndAction(null).start()
        outgoing.animate().translationX(-from * 0.3f).setDuration(SLIDE_MS)
            .setInterpolator(DecelerateInterpolator())
            .withEndAction {
                outgoing.visibility = View.INVISIBLE
                outgoing.translationX = 0f
            }
            .start()
        updateBottomNav()
    }

    private fun readAsset(path: String): String =
        assets.open(path).bufferedReader().use { it.readText() }

    companion object {
        private const val TAG = "AnimeApp"
        const val EXTRA_URL = "dev.animeapp.URL"
        private const val SLIDE_MS = 280L
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        pendingAnkiPermission?.complete(false)
        ankiExecutor.shutdown()
        webView.destroy()
        super.onDestroy()
    }
}
