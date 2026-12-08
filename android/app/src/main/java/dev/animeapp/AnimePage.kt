package dev.animeapp

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.util.Locale

/**
 * The "Anime" page: a small browser for the user's anime website, with Japanese subtitles
 * (.srt / .ass from the phone) shown on top of the video, kept in time with it.
 */
@SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
class AnimePage(
    private val activity: ComponentActivity,
    private val pickSubtitle: () -> Unit,
    private val goToNovels: () -> Unit,
) {
    private val context: Context = activity
    private val prefs = context.getSharedPreferences("animeapp_anime", Context.MODE_PRIVATE)
    private val handler = Handler(Looper.getMainLooper())

    /** The page itself (MainActivity keeps it clear of the status/navigation bars). */
    val view = LinearLayout(context)

    /** Covers the whole screen while a video is in fullscreen. */
    val fullscreenLayer = FrameLayout(context)

    private val pageArea = FrameLayout(context)
    private val browser = WebView(context)
    private val urlField = EditText(context)
    private val progress = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal)
    private val hint = TextView(context)
    private val subtitleBar = LinearLayout(context)
    private val subtitleName = TextView(context)
    private val delayLabel = TextView(context)
    private val subtitleView = TextView(context)

    private var cues: List<SubtitleCue> = emptyList()
    private var delaySeconds = 0.0

    // The latest report from the website's video.
    private var videoTime = 0.0
    private var videoPaused = true
    private var videoRate = 1.0
    private var reportedAt = 0L
    private var videoSource: JavaScriptReplyProxy? = null
    private val videoFrames = mutableSetOf<JavaScriptReplyProxy>()

    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

    var isShown = false
        private set

    private val tick = object : Runnable {
        override fun run() {
            updateSubtitle()
            handler.postDelayed(this, 100)
        }
    }

    init {
        buildViews()
        setUpBrowser()
    }

    // ---- Layout ---------------------------------------------------------------------------

    private fun dp(value: Int) = (value * context.resources.displayMetrics.density).toInt()

    private fun barButton(label: String, onClick: () -> Unit) = TextView(context).apply {
        text = label
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        gravity = Gravity.CENTER
        setPadding(dp(12), 0, dp(12), 0)
        minWidth = dp(44)
        isClickable = true
        isFocusable = true
        val outValue = TypedValue()
        context.theme.resolveAttribute(android.R.attr.selectableItemBackground, outValue, true)
        setBackgroundResource(outValue.resourceId)
        setOnClickListener { onClick() }
    }

    private fun buildViews() {
        view.orientation = LinearLayout.VERTICAL
        view.setBackgroundColor(Color.BLACK)

        val topBar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.rgb(24, 24, 27))
        }
        topBar.addView(barButton("◀ Novel") { goToNovels() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)))

        urlField.apply {
            hint = "Website address or search"
            setHintTextColor(Color.GRAY)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            inputType = InputType.TYPE_TEXT_VARIATION_URI or InputType.TYPE_CLASS_TEXT
            isSingleLine = true
            maxLines = 1
            imeOptions = EditorInfo.IME_ACTION_GO or EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_FORCE_ASCII
            setSelectAllOnFocus(true)
            // Some keyboards type a new line instead of "Go": treat it as Go.
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(s: Editable) {
                    if (s.contains('\n')) {
                        val typed = s.toString().replace("\n", "")
                        s.replace(0, s.length, typed)
                        open(typed)
                    }
                }
            })
            background = GradientDrawable().apply {
                setColor(Color.rgb(45, 45, 50))
                cornerRadius = dp(18).toFloat()
            }
            setPadding(dp(14), 0, dp(14), 0)
            setOnEditorActionListener { _, actionId, event ->
                val enter = event?.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN
                if (actionId == EditorInfo.IME_ACTION_GO || enter) {
                    open(text.toString())
                    true
                } else {
                    false
                }
            }
        }
        topBar.addView(urlField, LinearLayout.LayoutParams(0, dp(36), 1f).apply {
            gravity = Gravity.CENTER_VERTICAL
            marginStart = dp(4)
            marginEnd = dp(4)
        })
        topBar.addView(barButton("CC") { pickSubtitle() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)))
        view.addView(topBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)))

        // Shown once a subtitle file is loaded: its name and the timing controls.
        subtitleBar.apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.rgb(32, 32, 36))
            visibility = View.GONE
        }
        subtitleName.apply {
            setTextColor(Color.LTGRAY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            isSingleLine = true
            ellipsize = TextUtils.TruncateAt.MIDDLE
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), 0, dp(4), 0)
        }
        subtitleBar.addView(subtitleName, LinearLayout.LayoutParams(0, dp(40), 1f))
        subtitleBar.addView(barButton("−") { changeDelay(-0.5) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(40)))
        delayLabel.apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            gravity = Gravity.CENTER
            minWidth = dp(64)
        }
        subtitleBar.addView(delayLabel, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(40)))
        subtitleBar.addView(barButton("+") { changeDelay(0.5) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(40)))
        subtitleBar.addView(barButton("✕") { clearSubtitle() }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(40)))
        view.addView(subtitleBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        progress.apply {
            max = 100
            visibility = View.GONE
        }
        view.addView(progress, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)))

        pageArea.addView(browser, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        hint.apply {
            text = "Type the address of your anime website above.\n\n" +
                "Then tap CC to load a Japanese subtitle file (.srt / .ass) from your phone. " +
                "It shows on top of the video. Use − / + if it is early or late. " +
                "Drag the subtitle to move it."
            setTextColor(Color.LTGRAY)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            gravity = Gravity.CENTER
            setPadding(dp(32), dp(32), dp(32), dp(32))
            setBackgroundColor(Color.BLACK)
        }
        pageArea.addView(hint, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        subtitleView.apply {
            setTextColor(Color.WHITE)
            textLocale = Locale.JAPANESE
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setShadowLayer(dp(3).toFloat(), 0f, 0f, Color.BLACK)
            background = GradientDrawable().apply {
                setColor(Color.argb(150, 0, 0, 0))
                cornerRadius = dp(8).toFloat()
            }
            setPadding(dp(12), dp(6), dp(12), dp(6))
            visibility = View.INVISIBLE
        }
        makeDraggable(subtitleView)
        placeSubtitle(pageArea, fullscreen = false)
        view.addView(pageArea, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        fullscreenLayer.setBackgroundColor(Color.BLACK)
        fullscreenLayer.visibility = View.GONE
    }

    /** Lets the user drag the subtitle up or down, out of the way. */
    private fun makeDraggable(target: View) {
        var downY = 0f
        var startTranslation = 0f
        target.setOnTouchListener { v, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downY = event.rawY
                    startTranslation = v.translationY
                }
                MotionEvent.ACTION_MOVE -> {
                    val parent = v.parent as? View ?: return@setOnTouchListener true
                    val lowest = 0f
                    val highest = -(parent.height - v.height - dp(48)).toFloat().coerceAtLeast(0f)
                    v.translationY = (startTranslation + event.rawY - downY).coerceIn(highest, lowest)
                }
            }
            true
        }
    }

    private fun placeSubtitle(parent: FrameLayout, fullscreen: Boolean) {
        (subtitleView.parent as? ViewGroup)?.removeView(subtitleView)
        subtitleView.translationY = 0f
        subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, if (fullscreen) 26f else 20f)
        parent.addView(
            subtitleView,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
                bottomMargin = dp(if (fullscreen) 64 else 20)
                marginStart = dp(16)
                marginEnd = dp(16)
            },
        )
    }

    // ---- Browser --------------------------------------------------------------------------

    private fun setUpBrowser() {
        browser.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            setSupportMultipleWindows(false) // "open in new tab" links open here
            allowFileAccess = false
            // Some sites refuse to play in an app's WebView ("wv"); look like the normal browser.
            userAgentString = userAgentString.replace("; wv", "")
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser, true)

        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        ) {
            val script = context.assets.open("animeapp/video-time.js").bufferedReader().use { it.readText() }
            // Every site and every frame: video players are often inside an iframe.
            WebViewCompat.addWebMessageListener(browser, "AnimeAppVideo", setOf("*")) { _, message, _, _, reply ->
                message.data?.let { onVideoReport(it, reply) }
            }
            WebViewCompat.addDocumentStartJavaScript(browser, script, setOf("*"))
        }

        browser.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                // Stay on web pages; ignore links that would open other apps (ads, app stores…).
                val scheme = request.url.scheme
                return scheme != "http" && scheme != "https"
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                if (!urlField.hasFocus()) urlField.setText(url)
                if (url.startsWith("http")) prefs.edit().putString(PREF_LAST_URL, url).apply()
            }
        }

        browser.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                progress.progress = newProgress
                progress.visibility = if (newProgress < 100) View.VISIBLE else View.GONE
            }

            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                if (customView != null) {
                    callback.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                fullscreenLayer.addView(view, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                placeSubtitle(fullscreenLayer, fullscreen = true)
                fullscreenLayer.visibility = View.VISIBLE
                systemBars().apply {
                    systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    hide(WindowInsetsCompat.Type.systemBars())
                }
                activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            }

            override fun onHideCustomView() {
                leaveFullscreen()
            }
        }
    }

    private fun systemBars() = WindowCompat.getInsetsController(activity.window, activity.window.decorView)

    private fun leaveFullscreen() {
        val shown = customView ?: return
        val callback = customViewCallback
        customView = null
        customViewCallback = null
        fullscreenLayer.removeView(shown)
        fullscreenLayer.visibility = View.GONE
        placeSubtitle(pageArea, fullscreen = false)
        systemBars().show(WindowInsetsCompat.Type.systemBars())
        activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        callback?.onCustomViewHidden()
    }

    private fun open(input: String) {
        val text = input.trim()
        if (text.isEmpty()) return
        val url = when {
            text.startsWith("http://") || text.startsWith("https://") -> text
            !text.contains(' ') && text.contains('.') -> "https://$text"
            else -> "https://www.google.com/search?q=" + Uri.encode(text)
        }
        hideKeyboard()
        hint.visibility = View.GONE
        browser.loadUrl(url)
        browser.requestFocus()
    }

    private fun hideKeyboard() {
        val keyboard = context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
        keyboard.hideSoftInputFromWindow(urlField.windowToken, 0)
        urlField.clearFocus()
    }

    // ---- Subtitles ------------------------------------------------------------------------

    fun loadSubtitle(name: String, bytes: ByteArray) {
        val parsed = runCatching { Subtitles.parse(bytes) }.getOrDefault(emptyList())
        if (parsed.isEmpty()) {
            Toast.makeText(context, "No subtitles found in $name", Toast.LENGTH_LONG).show()
            return
        }
        cues = parsed
        delaySeconds = 0.0
        subtitleName.text = name
        updateDelayLabel()
        subtitleBar.visibility = View.VISIBLE
        Toast.makeText(context, "${parsed.size} subtitle lines loaded", Toast.LENGTH_SHORT).show()
        updateSubtitle()
    }

    private fun clearSubtitle() {
        cues = emptyList()
        subtitleBar.visibility = View.GONE
        updateSubtitle()
    }

    private fun changeDelay(step: Double) {
        delaySeconds = Math.round((delaySeconds + step) * 10) / 10.0
        updateDelayLabel()
        updateSubtitle()
    }

    private fun updateDelayLabel() {
        delayLabel.text = String.format(Locale.US, "%+.1fs", delaySeconds)
    }

    private fun onVideoReport(data: String, from: JavaScriptReplyProxy) {
        val report = runCatching { JSONObject(data) }.getOrNull() ?: return
        val paused = report.optBoolean("p", true)
        val now = SystemClock.elapsedRealtime()
        videoFrames += from
        // Another frame's paused video (an ad, a preview) must not take over the playing one.
        if (from != videoSource && paused && !videoPaused && now - reportedAt < 1500) return
        videoSource = from
        videoTime = report.optDouble("t", 0.0)
        videoPaused = paused
        videoRate = report.optDouble("r", 1.0)
        reportedAt = now
    }

    private fun updateSubtitle() {
        val now = SystemClock.elapsedRealtime()
        val playing = !videoPaused && reportedAt != 0L && now - reportedAt < 3000
        browser.keepScreenOn = playing

        val text = if (cues.isEmpty() || reportedAt == 0L) {
            ""
        } else {
            val position = videoTime + (if (playing) (now - reportedAt) / 1000.0 * videoRate else 0.0)
            // A positive delay shows each line later.
            val t = position - delaySeconds
            cues.asSequence()
                .takeWhile { it.start <= t }
                .filter { t < it.end }
                .map { it.text }
                .distinct()
                .joinToString("\n")
        }
        if (subtitleView.text.toString() != text) {
            subtitleView.text = text
            subtitleView.visibility = if (text.isEmpty()) View.INVISIBLE else View.VISIBLE
        }
    }

    // ---- Showing / hiding -----------------------------------------------------------------

    fun onShown() {
        isShown = true
        browser.onResume()
        if (browser.url == null) {
            val last = prefs.getString(PREF_LAST_URL, null)
            if (last != null) {
                hint.visibility = View.GONE
                browser.loadUrl(last)
            }
        }
        handler.removeCallbacks(tick)
        handler.post(tick)
    }

    fun onHidden() {
        isShown = false
        hideKeyboard()
        pauseVideos()
        browser.keepScreenOn = false
        handler.removeCallbacks(tick)
    }

    private fun pauseVideos() {
        for (frame in videoFrames) {
            runCatching { frame.postMessage("pause") }
        }
        videoPaused = true
    }

    /** The phone's Back button: leave fullscreen, then go back in the website. */
    fun handleBack(): Boolean {
        if (customView != null) {
            leaveFullscreen()
            return true
        }
        if (browser.canGoBack()) {
            browser.goBack()
            return true
        }
        return false
    }

    fun onPause() {
        if (isShown) pauseVideos()
        browser.onPause()
    }

    fun onResume() {
        if (isShown) browser.onResume()
    }

    fun destroy() {
        handler.removeCallbacks(tick)
        browser.destroy()
    }

    private companion object {
        const val PREF_LAST_URL = "last_url"
    }
}
