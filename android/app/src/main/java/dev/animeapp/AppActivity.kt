package dev.animeapp

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.os.Build
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.annotation.RequiresApi
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import android.view.Gravity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.graphics.Insets
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updateLayoutParams
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class AppActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var pages: FrameLayout
    private lateinit var playerPage: View
    /** The colours on the bars now: those of the tab on screen. */
    private var shownPalette: AppTheme.Palette? = null
    private lateinit var playerWebView: WebView
    /** The Home tab; a looked-up word opens the dictionary's search page in it. */
    private lateinit var homeWebView: WebView
    /** The User tab (all settings): made the first time it is opened. */
    private var userWebView: WebView? = null
    private lateinit var bottomNav: BottomNav
    private lateinit var motion: PageMotion
    private lateinit var root: FrameLayout
    private lateinit var dial: FloatingDial
    private lateinit var dialScript: String
    /** What each page wants of the floating button. */
    private val dialStates = mutableMapOf<WebView, FloatingDial.State>()
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    /** True while the picker is open for the Player (its videos go into the watch history). */
    private var pickingForPlayer = false
    private val mediaLibrary by lazy { MediaLibrary(applicationContext) }
    private val torrents by lazy { TorrentStreamer(applicationContext) }
    /** Dark / light / follow the phone (chosen in the User tab). */
    private val appLanguage by lazy { AppLanguage(applicationContext) { runOnUiThread(::applyLanguage) } }
    /** The name on the home screen. */
    private val appName by lazy { AppName(applicationContext) { runOnUiThread(::applyName) } }
    private val appTheme by lazy { AppTheme(applicationContext) { runOnUiThread(::applyTheme) } }
    private lateinit var container: LinearLayout

    /** What the status bar, the navigation bar and the camera take of the screen. */
    private var edges = Insets.NONE
    /** The phone has navigation buttons at the bottom, not gestures. */
    private var hasButtons = false
    private var bookFillsScreen = false
    /** A video is open and the phone is held sideways (its subtitle list beside it). */
    private val videoFillsScreen
        get() = dialStates[playerWebView]?.small == true && resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
    private val bookEdges by lazy { BookEdges(resources.displayMetrics.density) { runOnUiThread { for (view in listOf(webView, playerWebView)) view.evaluateJavascript(it, null) } } }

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
            if (pickingForPlayer) mediaLibrary.onPicked(uris)
            callback.onReceiveValue(uris)
        }

    /** The Player's "Buka folder": many videos at once (see MediaLibrary.pickFolder). */
    private val pickFolder =
        registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri -> mediaLibrary.onFolderPicked(uri) }

    /** AnkiDroid requests run here, one at a time, off the UI thread. */
    private val ankiExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private val ankiBridge by lazy { AnkiBridge(applicationContext, ::requestAnkiPermissionBlocking, userFonts) }
    private val userFonts by lazy { UserFonts(applicationContext) }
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


    // Our local "websites" (files inside the APK). Filled in onCreate.
    private lateinit var ttsuServer: LocalAssetServer
    private lateinit var yomitanServer: LocalAssetServer
    private lateinit var playerServer: LocalAssetServer
    private lateinit var ourHosts: Set<String>
    private lateinit var ourOrigins: Set<String>
    private lateinit var downloadsScript: String
    private lateinit var yomitanShim: String
    private lateinit var i18nScript: String
    private lateinit var homeBooksScript: String
    private var hasStartScripts = false
    private var isDebuggable = false

    /** Covers the whole screen while a video is in fullscreen. */
    private lateinit var fullscreenLayer: FrameLayout
    private var fullscreenView: View? = null
    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        applySystemBars()
        applyName()

        isDebuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        WebView.setWebContentsDebuggingEnabled(isDebuggable)

        ttsuServer = LocalAssetServer(
            assets, LocalAssetServer.TTSU_HOST, "ttsu", spaFallback = true, allowCrossOrigin = false,
        )
        yomitanServer = LocalAssetServer(
            assets, LocalAssetServer.YOMITAN_HOST, "yomitan", spaFallback = false, allowCrossOrigin = true,
        )
        playerServer = LocalAssetServer(
            assets, LocalAssetServer.PLAYER_HOST, "player", spaFallback = false, allowCrossOrigin = false,
        )
        ourHosts = setOf(ttsuServer.host, yomitanServer.host, playerServer.host)
        ourOrigins = setOf(ttsuServer.origin, yomitanServer.origin, playerServer.origin)

        downloadsScript = readAsset("animeapp/downloads.js")
        i18nScript = readAsset("animeapp/i18n-ja.js") + readAsset("animeapp/i18n.js")
        dialScript = readAsset("animeapp/dial.js")
        homeBooksScript = readAsset("animeapp/home-books.js")
        // Stand-in for the browser-extension system, so Yomitan can run in our WebViews.
        yomitanShim = readAsset("animeapp/yomitan-shim.js")
            .replace("__ANIMEAPP_YOMITAN_ORIGIN__", yomitanServer.origin)
            .replace("__ANIMEAPP_TTSU_ORIGIN__", ttsuServer.origin)
            .replace("__ANIMEAPP_YOMITAN_MANIFEST__", readAsset("yomitan/manifest.json"))
        hasStartScripts = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        if (!hasStartScripts) Log.w(TAG, "This WebView is too old for Yomitan (no document-start scripts)")

        homeWebView = createLocalWebView(onHistoryChanged = null, ownYomitan = false)
        homeWebView.addJavascriptInterface(HomeBridge(applicationContext, homeActions), HomeBridge.JS_NAME)
        val homeAnswers = HomeBridge.Answers { kind, json ->
            runOnUiThread { homeWebView.evaluateJavascript("window.homeAnswer && homeAnswer(${JSONObject.quote(kind)}, $json)", null) }
        }

        webView = createLocalWebView(onHistoryChanged = ::onReaderHistoryChanged)
        webView.visibility = View.INVISIBLE
        webView.addJavascriptInterface(homeAnswers, HomeBridge.ANSWERS_JS_NAME)
        webView.addJavascriptInterface(bookEdges, BookEdges.JS_NAME)
        if (hasStartScripts) WebViewCompat.addDocumentStartJavaScript(webView, BookEdges.START_SCRIPT, ourOrigins)
        // Export / backup files from ttsu are saved through this bridge.
        webView.addJavascriptInterface(DownloadBridge(applicationContext, appLanguage), DownloadBridge.JS_NAME)

        // The Player page (assets/player): video + subtitles, with the same dictionary popup.
        playerWebView = createLocalWebView(onHistoryChanged = null)
        playerWebView.addJavascriptInterface(homeAnswers, HomeBridge.ANSWERS_JS_NAME)
        playerWebView.addJavascriptInterface(bookEdges, BookEdges.JS_NAME)
        if (hasStartScripts) WebViewCompat.addDocumentStartJavaScript(playerWebView, BookEdges.START_SCRIPT, ourOrigins)
        // Watch history: videos stay playable after the app was closed (see MediaLibrary).
        playerWebView.addJavascriptInterface(mediaLibrary, MediaLibrary.JS_NAME)
        mediaLibrary.runScript = { script -> runOnUiThread { playerWebView.evaluateJavascript(script, null) } }
        mediaLibrary.openFolderPicker = {
            runOnUiThread {
                try {
                    pickFolder.launch(null)
                } catch (_: ActivityNotFoundException) {
                    mediaLibrary.onFolderPicked(null)
                }
            }
        }
        // Online: play from a magnet link while it downloads (see TorrentStreamer).
        playerWebView.addJavascriptInterface(torrents, TorrentStreamer.JS_NAME)
        playerWebView.addJavascriptInterface(jimakuFor(playerWebView), JimakuBridge.JS_NAME)
        playerPage = BottomNav.playerPage(this, playerWebView)
            .apply { visibility = View.GONE }

        // Main screen: the pages; the Home / Player / Reader / User bar floats over them (in root).
        pages = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(webView)
            addView(playerPage)
            addView(homeWebView)
        }
        motion = PageMotion(this, pages)
        bottomNav = BottomNav(this, ::onTabTapped).also { it.applyLanguage(appLanguage) }
        container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(pages, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        }
        // Keep the pages out from under the status bar / navigation bar; only a book or a video fills the screen.
        ViewCompat.setOnApplyWindowInsetsListener(container) { _, insets ->
            // As if the bars were there, also while a book or a film hides them.
            val system = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars())
            val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            val bars = Insets.max(system, cutout)
            edges = bars
            hasButtons = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.tappableElement()).run { maxOf(left, right, bottom) } > 0
            bookEdges.set(camera = cutout, bars = bars)
            fitPages()
            bottomNav.view.updateLayoutParams<FrameLayout.LayoutParams> { setMargins(bars.left, 0, bars.right, bars.bottom) }
            // The Player's search field is at the bottom: the keyboard pushes it up.
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            playerPage.setPadding(0, 0, 0, (keyboard - if (videoFillsScreen) 0 else bars.bottom).coerceAtLeast(0))
            if (::dial.isInitialized) {
                dial.setEdges(bars)
                dial.setKeyboard(insets.isVisible(WindowInsetsCompat.Type.ime()))
            }
            WindowInsetsCompat.CONSUMED
        }
        fullscreenLayer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
        }
        dial = FloatingDial(this, pages, ::loadDialItems, ::chooseDialItem)
        motion.mask = { listOfNotNull(navAreaInWindow(), dial.areaInWindow()) }
        root = FrameLayout(this).apply {
            addView(container)
            addView(
                bottomNav.view,
                FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM),
            )
            addView(dial)
            addView(fullscreenLayer)
        }

        setContentView(root)
        applyTheme()
        updateBottomNav()

        // The phone's Back button: first close what is open on the page (fullscreen, a menu, the
        // video or the book), then the Home tab, then leave the app.
        onBackPressedDispatcher.addCallback(this) {
            val user = userWebView
            val leaveApp = {
                isEnabled = false
                onBackPressedDispatcher.onBackPressed()
                isEnabled = true
            }
            when {
                // The Player first closes its popup or the settings beside the video.
                fullscreenView != null && bottomNav.selected == AppPage.PLAYER -> askPage(playerWebView) { leaveFullscreen() }
                fullscreenView != null -> leaveFullscreen()
                dial.isOpen -> dial.close()
                bottomNav.selected == AppPage.USER && user != null && !isUserList(user.url) ->
                    // Yomitan's own settings open from the dictionary page: back there, else the menu.
                    if (Uri.parse(user.url ?: "").host == LocalAssetServer.YOMITAN_HOST && user.canGoBack()) user.goBack()
                    else backToUserList()
                bottomNav.selected == AppPage.USER -> showPage(AppPage.HOME)
                bottomNav.selected == AppPage.PLAYER -> askPage(playerWebView) { showPage(AppPage.HOME) }
                bottomNav.selected == AppPage.READER ->
                    askPage(webView) { if (isShelf(webView.url)) showPage(AppPage.HOME) else webView.loadUrl(shelfUrl) }
                !isHome(homeWebView.url) -> motion.open(homeWebView, homeUrl, forward = false)
                else -> leaveApp()
            }
        }

        homeWebView.loadUrl(homeUrl)
        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            webView.loadUrl(startUrl(intent) ?: shelfUrl)
        }
        playerWebView.loadUrl("${playerServer.origin}/")
        // Asked for a page of the Reader, or Android closed the app while a book was open: back there.
        if (startUrl(intent) != null || savedInstanceState?.getString(STATE_PAGE) == AppPage.READER.name) {
            showPage(AppPage.READER, slide = false)
        }
    }

    /**
     * A WebView for our own local pages (ttsu, the Player): files come from the APK, Yomitan's
     * popup works, cards go to AnkiDroid, and links to other websites open in the browser.
     * [ownYomitan] false: no popup on our pages in it, only Yomitan's own pages work (less to start).
     */
    @SuppressLint("SetJavaScriptEnabled")
    private fun createLocalWebView(onHistoryChanged: (() -> Unit)?, ownYomitan: Boolean = true): WebView = WebView(this).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.mediaPlaybackRequiresUserGesture = false

        // Dark / light theme, for every page and frame of ours (see AppTheme).
        addJavascriptInterface(appTheme, AppTheme.JS_NAME)
        // Indonesian / English / Japanese (see AppLanguage).
        addJavascriptInterface(appLanguage, AppLanguage.JS_NAME)
        addJavascriptInterface(appName, AppName.JS_NAME)
        // The floating button (see FloatingDial).
        val view = this
        addJavascriptInterface(
            FloatingDial.Host(
                onUpdate = { state -> runOnUiThread { dialStates[view] = state; updateDial() } },
                onMenu = { items -> runOnUiThread { if (view === currentWebView()) dial.showItems(FloatingDial.parseItems(items)) } },
                onToast = { text -> runOnUiThread { Toast.makeText(applicationContext, text, Toast.LENGTH_SHORT).show() } },
            ),
            "AnimeAppDialHost",
        )
        if (hasStartScripts) {
            WebViewCompat.addDocumentStartJavaScript(this, AppTheme.START_SCRIPT, ourOrigins)
            WebViewCompat.addDocumentStartJavaScript(this, i18nScript, ourOrigins)
            WebViewCompat.addDocumentStartJavaScript(this, dialScript, ourOrigins)
            WebViewCompat.addDocumentStartJavaScript(this, downloadsScript, ourOrigins)
            // Must run before any Yomitan code, in every frame of our origins.
            WebViewCompat.addDocumentStartJavaScript(this, yomitanShim, if (ownYomitan) ourOrigins else setOf(yomitanServer.origin))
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
                ttsuServer.handle(request.url)
                    ?: yomitanServer.handle(request.url)
                    ?: userFonts.handle(request.url)
                    ?: (if (isPlayer(view)) mediaLibrary.handle(request.url, request) ?: torrents.handle(request.url, request) else null)
                    ?: playerServer.handle(request.url)

            override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                onHistoryChanged?.invoke()
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (view === homeWebView && isDictionarySearch(url)) view.evaluateJavascript(HomeBridge.SEARCH_STYLE, null)
                motion.pageLoaded(view, url)
                // Older WebViews: add the script once the page has loaded.
                if (!hasStartScripts && Uri.parse(url).host in ourHosts) {
                    view.evaluateJavascript(downloadsScript, null)
                }
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                // ttsu's Settings / Statistics (e.g. the dictionary popup's settings button) open
                // in the User tab, where all settings live.
                if (view !== userWebView && isSettingsPage(request.url)) {
                    openInUser(request.url.toString())
                    return true
                }
                // Links on the Home tab to the settings, its own or Yomitan's.
                if (view === homeWebView && request.isForMainFrame && request.url.host in ourHosts) {
                    val url = request.url.toString()
                    when {
                        isUserList(url) -> onTabTapped(AppPage.USER)
                        isHome(url) || isDictionarySearch(url) -> return false
                        else -> openInUser(url)
                    }
                    return true
                }
                if (view === userWebView && request.isForMainFrame && request.url.host in ourHosts) {
                    // ttsu's way out of Settings (its book shelf), or a link back, leads to the User menu.
                    if (isShelf(request.url.toString()) || isUserList(request.url.toString())) backToUserList() else openInUser(request.url.toString())
                    return true
                }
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
                pickingForPlayer = isPlayer(view)

                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = if (params.acceptTypes.singleOrNull() == "image/*") "image/*" else "*/*"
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

            // No grey "play" poster before a video's first frame: the stage just stays black.
            override fun getDefaultVideoPoster(): Bitmap =
                Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)

            // Fullscreen video (the Player's fullscreen button, or a video's own).
            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                if (fullscreenView != null) {
                    callback.onCustomViewHidden()
                    return
                }
                fullscreenView = view
                fullscreenCallback = callback
                fullscreenLayer.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                fullscreenLayer.visibility = View.VISIBLE
                takeFullscreenBack(true)
                WindowCompat.getInsetsController(window, window.decorView).apply {
                    systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    hide(WindowInsetsCompat.Type.systemBars())
                }
                // The Player watches films sideways; WebView ignores screen.orientation.lock().
                if (bottomNav.selected == AppPage.PLAYER) {
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                }
            }

            override fun onHideCustomView() {
                leaveFullscreen()
            }
        }
    }

    private val shelfUrl get() = "${ttsuServer.origin}/manage"

    private fun isShelf(url: String?) = url?.substringBefore('?')?.trimEnd('/') == shelfUrl

    /**
     * Back was pressed: an open dictionary popup closes. Without one the page gets an "animeapp-back" event. If it did something with it (it
     * called preventDefault) that was all, else [otherwise] runs.
     */
    private fun askPage(view: WebView, otherwise: () -> Unit) {
        view.evaluateJavascript(
            "!!(window.animeappClosePopup && animeappClosePopup()) || " +
                "!window.dispatchEvent(new CustomEvent('animeapp-back', {cancelable: true, detail: {home: false}}))",
        ) { handled -> if (handled != "true") otherwise() }
    }

    /** Subtitles from Jimaku: the Player searches them, the settings hold the key. */
    private fun jimakuFor(view: WebView) =
        JimakuBridge(applicationContext) { script -> runOnUiThread { view.evaluateJavascript(script, null) } }

    // ---- The Home tab (home.html, HomeBridge) ----

    private val homeUrl get() = "${playerServer.origin}/home.html"

    private fun isHome(url: String?) = url == null || url.substringBefore('?') == homeUrl

    private fun isDictionarySearch(url: String?) = url?.substringBefore('?') == "${yomitanServer.origin}/search.html"

    /** The Home tab comes on screen: it looks again at what was watched, read and made. */
    private fun refreshHome() = homeWebView.evaluateJavascript("window.homeRefresh && homeRefresh()", null)

    private val homeActions = object : HomeBridge.Actions {
        override fun askPages() = runOnUiThread {
            webView.evaluateJavascript(homeBooksScript, null)
            playerWebView.evaluateJavascript(HomeBridge.DICTIONARIES_SCRIPT, null)
        }

        override fun openVideo(id: String) = runOnUiThread {
            showPage(AppPage.PLAYER)
            playerWebView.evaluateJavascript("window.animeAppPlay && animeAppPlay(${JSONObject.quote(id)})", null)
        }

        override fun openBook(id: Int) = runOnUiThread {
            val open = webView.url?.let(Uri::parse)
            if (!isBook(webView.url) || open?.getQueryParameter("id") != "$id") webView.loadUrl("${ttsuServer.origin}/b?id=$id")
            showPage(AppPage.READER)
        }

        override fun openTab(page: AppPage) = runOnUiThread { showPage(page) }

        override fun search(text: String) = runOnUiThread {
            motion.open(homeWebView, "${yomitanServer.origin}/search.html?query=${Uri.encode(text)}", forward = true)
        }
    }

    /**
     * In fullscreen WebView takes Back for itself and leaves at once; we ask the page first. Android 13
     * and later: [fullscreenBack], above WebView's own callback. Before that: the key (below).
     */
    @get:RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private val fullscreenBack by lazy {
        OnBackInvokedCallback { onBackPressedDispatcher.onBackPressed() }
    }

    private fun takeFullscreenBack(take: Boolean) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (take) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_OVERLAY, fullscreenBack)
        else onBackInvokedDispatcher.unregisterOnBackInvokedCallback(fullscreenBack)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (fullscreenView == null || event.keyCode != KeyEvent.KEYCODE_BACK) return super.dispatchKeyEvent(event)
        if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) onBackPressedDispatcher.onBackPressed()
        return true
    }

    private fun isPlayer(view: WebView) = ::playerWebView.isInitialized && view === playerWebView

    private fun leaveFullscreen() {
        val shown = fullscreenView ?: return
        val callback = fullscreenCallback
        fullscreenView = null
        fullscreenCallback = null
        fullscreenLayer.removeView(shown)
        fullscreenLayer.visibility = View.GONE
        takeFullscreenBack(false)
        barsHidden = false
        WindowCompat.getInsetsController(window, window.decorView).show(WindowInsetsCompat.Type.systemBars())
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        updateDial()
        callback?.onCustomViewHidden()
    }

    /** "Local media" in the Player's top bar: back to the player's start screen to pick files. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        startUrl(intent)?.let {
            webView.loadUrl(it)
            showPage(AppPage.READER)
        }
    }

    /** Optional start page (only our own local pages), e.g. Yomitan's settings. */
    private fun startUrl(intent: Intent?): String? {
        val url = intent?.getStringExtra(EXTRA_URL) ?: return null
        val hosts = setOf(LocalAssetServer.TTSU_HOST, LocalAssetServer.YOMITAN_HOST)
        return url.takeIf { Uri.parse(it).let { u -> u.scheme == "https" && u.host in hosts } }
    }

    /** The bar's place follows the page on screen: away while it is scrolled, watched or read. */
    private fun updateBottomNav() = updateDial()

    /** The bar's place in the window, while it is to be seen. */
    private fun navAreaInWindow(): Rect? {
        val bar = bottomNav.view
        if (bar.visibility != View.VISIBLE) return null
        val at = IntArray(2).also(bar::getLocationInWindow)
        return Rect(at[0], at[1], at[0] + bar.width, at[1] + bar.height)
    }

    private fun currentWebView(): WebView? = when (bottomNav.selected) {
        AppPage.HOME -> homeWebView
        AppPage.PLAYER -> playerWebView
        AppPage.READER -> webView
        AppPage.USER -> userWebView
    }

    /** Bar and floating button follow the page on screen; the button is top left while reading. */
    private fun updateDial() {
        if (!::dial.isInitialized) return
        val view = currentWebView()
        val reading = view === webView && isBook(webView.url)
        fitPages()
        fillScreen(reading || (view === playerWebView && videoFillsScreen))
        val state = dialStates[view] ?: FloatingDial.State()
        val nav = state.nav && !reading
        val palette = if (view === playerWebView) appTheme.watchPalette else appTheme.palette
        if (palette != shownPalette) {
            shownPalette = palette
            container.setBackgroundColor(palette.page)
            pages.setBackgroundColor(palette.page)
            bottomNav.applyTheme(palette)
            dial.applyTheme(palette)
        }
        motion.setBarVisible(bottomNav.view, nav)
        dial.show(state, topLeft = reading, raised = if (nav) bottomNav.view.height else 0)
    }

    private fun isBook(url: String?) = Uri.parse(url ?: "").run {
        host == LocalAssetServer.TTSU_HOST && path?.trimEnd('/') == "/b"
    }

    /** A book or a video held sideways gets the whole screen, the other pages what the bars leave. */
    private fun fitPages() {
        val url = webView.url
        // On its way from a book to the settings, the Reader comes back to the book at once.
        if (!isSettingsPage(url?.let(Uri::parse))) bookFillsScreen = isBook(url)
        for (page in listOfNotNull(homeWebView, webView, playerPage, userWebView)) {
            val fills = (page === webView && bookFillsScreen) || (page === playerPage && videoFillsScreen)
            val free = if (fills) Insets.NONE else edges
            val layout = page.layoutParams as? FrameLayout.LayoutParams ?: continue
            if (Insets.of(layout.leftMargin, layout.topMargin, layout.rightMargin, layout.bottomMargin) == free) continue
            page.updateLayoutParams<FrameLayout.LayoutParams> { setMargins(free.left, free.top, free.right, free.bottom) }
        }
    }

    private var barsHidden = false

    /**
     * While reading or watching, the clock goes. The line for gestures stays (Back would need two swipes
     * without it); navigation buttons would lie on the text, so they go too.
     */
    private fun fillScreen(fill: Boolean) {
        if (fullscreenView != null || fill == barsHidden) return
        barsHidden = fill
        WindowCompat.getInsetsController(window, window.decorView).apply {
            if (fill) {
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(if (hasButtons) WindowInsetsCompat.Type.systemBars() else WindowInsetsCompat.Type.statusBars())
            } else {
                show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    private fun loadDialItems(done: (List<FloatingDial.Item>) -> Unit) {
        val view = currentWebView() ?: return done(emptyList())
        view.evaluateJavascript("window.animeAppDialMenu ? animeAppDialMenu.list() : []") {
            done(FloatingDial.parseItems(it))
        }
    }

    private fun chooseDialItem(index: Int) {
        val view = currentWebView() ?: return
        view.evaluateJavascript("window.animeAppDialMenu ? animeAppDialMenu.run($index) : ''") { answer ->
            // The file picker only opens for a real tap on the page.
            if (answer == "\"tap\"") tap(view)
        }
    }

    private fun tap(view: View) {
        val now = android.os.SystemClock.uptimeMillis()
        fun send(action: Int, time: Long) {
            val event = android.view.MotionEvent.obtain(now, time, action, view.width / 2f, view.height / 2f, 0)
            event.source = android.view.InputDevice.SOURCE_TOUCHSCREEN
            view.dispatchTouchEvent(event)
            event.recycle()
        }
        // A moment for the page to show what is to be tapped.
        view.postDelayed({
            send(android.view.MotionEvent.ACTION_DOWN, android.os.SystemClock.uptimeMillis())
            view.postDelayed({ send(android.view.MotionEvent.ACTION_UP, android.os.SystemClock.uptimeMillis()) }, 50)
        }, 60)
    }

    /** ttsu's Settings and Statistics pages: they belong to the User tab. */
    private fun isSettingsPage(uri: Uri?): Boolean =
        uri != null && uri.host == LocalAssetServer.TTSU_HOST &&
            uri.path?.trimEnd('/') in setOf("/settings", "/statistics")

    private val userListUrl by lazy {
        val version = runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull() ?: ""
        "${playerServer.origin}/user.html?v=${Uri.encode(version)}"
    }

    private fun isUserList(url: String?) = url?.substringBefore('?') == userListUrl.substringBefore('?')

    private var leavingToSettings = false

    /** Reader: ttsu went to Settings / Statistics (e.g. from inside a book) -> show it in User. */
    private fun onReaderHistoryChanged() {
        val url = webView.url
        if (url != null && isSettingsPage(Uri.parse(url))) {
            // The Reader reloads the book / book list it came from (ttsu saved the place before
            // leaving); the page itself opens in the User tab. (Going "back" while ttsu was still
            // switching pages left the Settings page on screen.)
            val history = webView.copyBackForwardList()
            val previous = history.getItemAtIndex(history.currentIndex - 1)?.url
                ?.takeUnless { isSettingsPage(Uri.parse(it)) }
                ?: shelfUrl
            if (!leavingToSettings) {
                leavingToSettings = true
                // Both show the same page at that moment: switch without sliding. The book loads
                // again behind a picture, while the bottom bar is still away: loading it at
                // another height would land a line off.
                openInUser(url, slide = false)
                motion.holdStill {
                    leavingToSettings = false
                    webView.loadUrl(previous)
                }
            }
        }
        updateBottomNav()
    }

    /** The User tab's WebView, made on first use (saves memory until it is needed). */
    private fun userView(): WebView = userWebView
        ?: createLocalWebView(onHistoryChanged = ::onUserHistoryChanged).also {
            it.setBackgroundColor(appTheme.palette.page)
            it.visibility = View.INVISIBLE
            pages.addView(it)
            userWebView = it
            // Backups and statistics are exported from the settings too.
            it.addJavascriptInterface(DownloadBridge(applicationContext, appLanguage), DownloadBridge.JS_NAME)
            it.addJavascriptInterface(jimakuFor(it), JimakuBridge.JS_NAME)
            fitPages()
            it.loadUrl(userListUrl)
        }

    /** User tab: ttsu left its Settings (its exit button goes to the book list) -> back to the list. */
    private fun onUserHistoryChanged() {
        val user = userWebView ?: return
        val uri = user.url?.let(Uri::parse) ?: return
        if (uri.host == LocalAssetServer.TTSU_HOST && !isSettingsPage(uri)) user.post { backToUserList() }
    }

    /** Loads the menu afresh: going back in history does nothing on pages opened without a touch. */
    private fun backToUserList() {
        val user = userWebView ?: return
        if (bottomNav.selected == AppPage.USER) motion.open(user, userListUrl, forward = false) else user.loadUrl(userListUrl)
    }

    /** A tab on the bottom bar was tapped. User always opens on its menu, not on a page left open. */
    private fun onTabTapped(page: AppPage) {
        if (page == AppPage.HOME && !isHome(homeWebView.url)) {
            if (bottomNav.selected == AppPage.HOME) motion.open(homeWebView, homeUrl, forward = false) else homeWebView.loadUrl(homeUrl)
        }
        userRequest++
        if (page == AppPage.USER && !isUserList(userWebView?.url ?: userListUrl)) backToUserList()
        if (page == AppPage.USER && userWebView == null) {
            // First time: come in once the menu is there, not as an empty page.
            val request = userRequest
            motion.whenLoaded(userView(), userListUrl) { if (request == userRequest) showPage(AppPage.USER) }
            return
        }
        showPage(page)
    }

    /**
     * Opens [url] (one of ttsu's settings pages) in the User tab. From another tab, User is shown
     * once the page is there, so the menu does not flash by.
     */
    private fun openInUser(url: String, slide: Boolean = true) {
        val user = userView()
        if (bottomNav.selected == AppPage.USER) {
            motion.open(user, url, forward = true)
            return
        }
        val request = ++userRequest
        motion.finish()
        user.loadUrl(url)
        motion.whenLoaded(user, url) {
            if (request == userRequest) showPage(AppPage.USER, slide)
        }
    }

    /** Counts the pages asked for in User; a tab tapped meanwhile cancels the one still loading. */
    private var userRequest = 0

    private fun pageView(page: AppPage): View = when (page) {
        AppPage.HOME -> homeWebView
        AppPage.PLAYER -> playerPage
        AppPage.READER -> webView
        AppPage.USER -> userView()
    }

    /** Slides to [page]: from the right if it sits right of the current tab, else from the left. */
    private fun showPage(page: AppPage, slide: Boolean = true) {
        val current = bottomNav.selected
        if (page == current) return
        userRequest++
        if (current == AppPage.PLAYER) pauseVideo()
        if (page == AppPage.HOME) refreshHome()
        val incoming = pageView(page)
        bottomNav.select(page)
        // The bar was just used, or the page is new: it stays until the page is scrolled.
        val incomingWeb = currentWebView()
        dialStates[incomingWeb]?.let { dialStates[incomingWeb!!] = it.copy(nav = !it.small) } // never over a video
        incomingWeb?.evaluateJavascript("window.animeAppNav && animeAppNav.show()", null)
        val show = { incoming.visibility = View.VISIBLE }
        val settle = {
            for (view in listOfNotNull(homeWebView, playerPage, webView, userWebView)) {
                if (view !== pageView(bottomNav.selected)) view.visibility = View.INVISIBLE
            }
            // Out of sight now: put the User tab back on its menu for next time.
            if (current == AppPage.USER && bottomNav.selected != AppPage.USER && !isUserList(userWebView?.url)) {
                backToUserList()
            }
        }
        if (slide) {
            motion.slide(incoming, fromRight = page.ordinal > current.ordinal, show, settle)
        } else {
            motion.finish()
            incoming.animate().cancel()
            incoming.translationX = 0f
            show()
            incoming.bringToFront()
            settle()
        }
        updateBottomNav()
    }

    private fun readAsset(path: String): String =
        assets.open(path).bufferedReader().use { it.readText() }

    companion object {
        private const val TAG = "AnimeApp"
        const val EXTRA_URL = "dev.animeapp.URL"
        private const val STATE_PAGE = "page"
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
        outState.putString(STATE_PAGE, bottomNav.selected.name)
    }

    /** Status and navigation bar icons: light on the dark theme, dark on the light theme. */
    private fun applySystemBars() {
        if (appTheme.isDark) {
            enableEdgeToEdge(
                statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
                navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            )
        } else {
            enableEdgeToEdge(
                statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
                navigationBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            )
        }
    }

    /** Puts the current theme on the native bars and on every page. */
    private fun applyTheme() {
        val palette = appTheme.palette
        if (fullscreenView == null) applySystemBars()
        BottomNav.applyTheme(playerPage, appTheme.watchPalette)
        updateDial()
        val script = AppTheme.script(appTheme.resolvedName)
        for (view in listOfNotNull(homeWebView, webView, playerWebView, userWebView)) {
            view.setBackgroundColor(if (view === playerWebView) appTheme.watchPalette.page else palette.page)
            view.evaluateJavascript(script, null)
        }
    }

    /** The name in the list of recent apps. */
    @Suppress("DEPRECATION")
    private fun applyName() {
        setTaskDescription(ActivityManager.TaskDescription(appName.current))
    }

    /** Switches every page to the language chosen in the User tab. */
    private fun applyLanguage() {
        bottomNav.applyLanguage(appLanguage)
        val script = AppLanguage.script(appLanguage.current)
        for (view in listOfNotNull(homeWebView, webView, playerWebView, userWebView)) view.evaluateJavascript(script, null)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // "Ikut perangkat": the phone switched between dark and light.
        if (appTheme.mode == "system") applyTheme()
        updateDial() // a video fills the screen only sideways
        // Turning the phone resets the colour of the clock and battery icons.
        window.decorView.post { if (fullscreenView == null) applySystemBars() }
    }

    private fun pauseVideo() {
        playerWebView.evaluateJavascript("window.animeAppPause && animeAppPause()", null)
    }

    override fun onResume() {
        super.onResume()
        refreshHome()
    }

    /** The app is no longer on screen: the video must not go on unseen. */
    override fun onStop() {
        pauseVideo()
        super.onStop()
        // Closes this screen when the name changed; not while it waits for a file or a permission.
        if (pendingFileCallback == null && pendingAnkiPermission == null && !isChangingConfigurations) appName.apply()
    }

    override fun onDestroy() {
        pendingAnkiPermission?.complete(false)
        ankiExecutor.shutdown()
        homeWebView.destroy()
        webView.destroy()
        playerWebView.destroy()
        userWebView?.destroy()
        if (isFinishing) torrents.shutdown()
        super.onDestroy()
    }
}
