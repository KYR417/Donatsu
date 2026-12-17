package dev.animeapp

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.animation.OvershootInterpolator
import android.view.animation.PathInterpolator
import android.webkit.JavascriptInterface
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.graphics.Insets
import androidx.core.graphics.PathParser
import org.json.JSONArray
import org.json.JSONObject

/**
 * The app's one floating button (speed dial). It lies above all pages, so it stays put while
 * they slide; tapping it fans out the actions of the page shown now. The pages hand over their
 * actions through assets/animeapp/dial.js.
 *
 * [anchor]: the area of the pages. [loadItems] asks the current page for its actions,
 * [choose] runs the one at an index.
 */
@SuppressLint("ViewConstructor")
class FloatingDial(
    context: Context,
    private val anchor: View,
    private val loadItems: (done: (List<Item>) -> Unit) -> Unit,
    private val choose: (index: Int) -> Unit,
) : FrameLayout(context) {

    /** An action: its name and its icon. */
    class Item(val label: String, val icon: Icon?)

    /** An SVG icon: the size of its drawing and its path. */
    class Icon(val width: Float, val height: Float, val data: String) {
        val path: Path? by lazy { runCatching { PathParser.createPathFromPathData(data) }.getOrNull() }
    }

    /** What the page shown now wants; see dial.js. */
    /** [nav]: the page lets the bottom bar show (it hides while scrolling down). */
    data class State(val hidden: Boolean = false, val idle: Boolean = false, val icon: String? = null, val lift: Int = 0, val nav: Boolean = true, val small: Boolean = false)

    /** Lets a page report its [State] (one for each WebView). */
    class Host(
        private val onUpdate: (State) -> Unit,
        private val onMenu: (String) -> Unit,
        private val onToast: (String) -> Unit,
    ) {
        /** Another list of actions, after one of the first was chosen. */
        @JavascriptInterface
        fun menu(items: String) = onMenu(items)

        @JavascriptInterface
        fun toast(text: String) = onToast(text)

        @JavascriptInterface
        fun update(hidden: Boolean, idle: Boolean, icon: String?, lift: Int, nav: Boolean, small: Boolean) =
            onUpdate(State(hidden, idle, icon, lift, nav, small))
    }

    private val fab = Fab()
    private val scrim = View(context).apply {
        visibility = GONE
        setOnClickListener { close() }
    }
    private val rows = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        clipChildren = false
        clipToPadding = false
        setOnClickListener { close() }
    }
    private val menu = ScrollView(context).apply {
        visibility = GONE
        isVerticalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
        clipChildren = false
        clipToPadding = false
        addView(rows)
    }

    private var state = State()
    private var topLeft = false
    private var raised = 0
    private var keyboard = false
    private var edges = Insets.NONE
    private var dark = true
    private var placed = false
    private val goIdle = Runnable { if (state.idle && !isOpen) fab.animate().alpha(IDLE_ALPHA).setDuration(600).start() }

    var isOpen = false
        private set
    private var asking = false

    private val shown get() = !state.hidden && !keyboard

    init {
        clipChildren = false
        addView(scrim, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        addView(menu, LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        addView(fab, LayoutParams(dp(SIZE), dp(SIZE)))
        anchor.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> post { place(false) } }
        fab.setOnClickListener {
            it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
            if (isOpen) close() else open()
        }
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    /** Where the button is in the window (with its shadow), or null if it is not to be seen. */
    fun areaInWindow(): Rect? {
        if (!isShown || fab.visibility != VISIBLE || fab.alpha < 0.05f) return null
        val at = IntArray(2).also(fab::getLocationInWindow)
        val margin = dp(14)
        val size = (dp(SIZE) * fab.scaleX).toInt()
        return Rect(at[0] - margin, at[1] - margin, at[0] + size + margin, at[1] + size + margin)
    }

    /**
     * The page shown now and where it wants the button ([topLeft]: while reading a book;
     * [raised]: px higher, above the bottom bar).
     */
    fun show(next: State, topLeft: Boolean, raised: Int) {
        val moved = topLeft != this.topLeft || (!topLeft && (next.lift != state.lift || next.small != state.small || raised != this.raised))
        val wasShown = shown
        val changed = next != state || moved
        state = next
        this.topLeft = topLeft
        this.raised = raised
        if (moved && shown && wasShown) place(true)
        if (wasShown != shown) showOrHide()
        if (changed) {
            fab.setIcon(next.icon)
            wake()
        }
    }

    /** What the bars and the camera take of the screen: the button keeps clear of it. */
    fun setEdges(next: Insets) {
        if (next == edges) return
        edges = next
        place(false)
    }

    /** Typing: the button makes room. */
    fun setKeyboard(visible: Boolean) {
        if (visible == keyboard) return
        val wasShown = shown
        keyboard = visible
        if (wasShown != shown) showOrHide()
    }

    fun applyTheme(palette: AppTheme.Palette) {
        dark = palette.dark
        fab.applyTheme(palette)
        scrim.setBackgroundColor(if (dark) Color.argb(150, 0, 0, 0) else Color.argb(60, 0, 0, 0))
    }

    private fun showOrHide() {
        if (!shown) close()
        fab.animate().cancel()
        if (shown && placed) place(false) // it may have to be elsewhere than when it went
        if (shown) {
            fab.visibility = VISIBLE
            val scale = restScale
            fab.animate().alpha(1f).scaleX(scale).scaleY(scale).setDuration(220).setInterpolator(EASE).withEndAction(null).start()
            wake()
        } else {
            fab.animate().alpha(0f).scaleX(0.7f).scaleY(0.7f).setDuration(160).withEndAction { fab.visibility = GONE }.start()
        }
    }

    /** Fully visible again; on pages meant for reading or watching it turns faint after a while. */
    private fun wake() {
        removeCallbacks(goIdle)
        if (!shown) return
        fab.animate().alpha(1f).setDuration(160).start()
        if (state.idle) postDelayed(goIdle, IDLE_MS)
    }

    private val restScale get() = if (topLeft || state.small) 0.8f else 1f

    /** Puts the button in its corner of the pages. */
    private fun place(animate: Boolean) {
        if (anchor.width == 0 || width == 0) return
        val a = IntArray(2).also(anchor::getLocationInWindow)
        val o = IntArray(2).also(::getLocationInWindow)
        val left = (a[0] - o[0]).toFloat()
        val top = (a[1] - o[1]).toFloat()
        val margin = if (state.small) 8 else 20
        val x = if (topLeft) left + edges.left + dp(12) else left + anchor.width - edges.right - dp(margin) - dp(SIZE) * restScale
        val y = if (topLeft) top + edges.top + dp(12) else top + anchor.height - edges.bottom - dp(margin + state.lift) - dp(SIZE) * restScale - raised
        fab.pivotX = 0f
        fab.pivotY = 0f
        fab.animate().cancel()
        if (animate && placed && ValueAnimator.areAnimatorsEnabled()) {
            fab.animate().translationX(x).translationY(y).scaleX(restScale).scaleY(restScale)
                .setDuration(420).setInterpolator(EASE).start()
        } else {
            fab.translationX = x
            fab.translationY = y
            if (shown) {
                fab.scaleX = restScale
                fab.scaleY = restScale
            }
        }
        if (!placed) {
            placed = true
            showOrHide()
        }
        if (isOpen && !animate) close() // the phone was turned
    }

    private fun open() {
        if (asking) return
        asking = true
        loadItems { items ->
            asking = false
            if (items.isNotEmpty() && shown) openWith(items)
        }
    }

    /** Fans out [items] (a page's second menu). */
    fun showItems(items: List<Item>) {
        if (items.isNotEmpty() && shown) openWith(items)
    }

    private fun openWith(items: List<Item>) {
        isOpen = true
        wake()
        fab.setOpen(true)
        rows.removeAllViews()
        rows.gravity = if (topLeft) Gravity.START else Gravity.END
        items.forEachIndexed { index, item ->
            rows.addView(row(item, index), LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }

        val gap = dp(8)
        val size = dp(SIZE) * restScale
        val room = if (topLeft) height - edges.bottom - (fab.translationY + size).toInt() - gap * 2 else fab.translationY.toInt() - edges.top - dp(16)
        rows.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.AT_MOST), MeasureSpec.UNSPECIFIED)
        menu.layoutParams = LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, minOf(rows.measuredHeight, room)).apply {
            gravity = Gravity.TOP or Gravity.START
        }
        menu.translationX = if (topLeft) fab.translationX else fab.translationX + size - rows.measuredWidth
        menu.translationY = if (topLeft) fab.translationY + size + gap
        else fab.translationY - gap - minOf(rows.measuredHeight, room)
        menu.visibility = VISIBLE
        if (!topLeft) menu.post { menu.scrollTo(0, rows.measuredHeight) }

        scrim.animate().cancel()
        scrim.visibility = VISIBLE
        scrim.alpha = 0f
        scrim.animate().alpha(1f).setDuration(220).withEndAction(null).start()
        for (i in 0 until rows.childCount) {
            val row = rows.getChildAt(i)
            val order = if (topLeft) i else rows.childCount - 1 - i
            row.alpha = 0f
            row.scaleX = 0.85f
            row.scaleY = 0.85f
            row.translationY = dp(14).toFloat() * if (topLeft) -1 else 1
            row.animate().alpha(1f).scaleX(1f).scaleY(1f).translationY(0f)
                .setStartDelay(order * 30L).setDuration(280).setInterpolator(EASE).start()
        }
    }

    fun close() {
        if (!isOpen) return
        isOpen = false
        wake()
        fab.setOpen(false)
        scrim.animate().alpha(0f).setDuration(CLOSE_MS).withEndAction { scrim.visibility = GONE }.start()
        for (i in 0 until rows.childCount) {
            rows.getChildAt(i).animate().alpha(0f).translationY(dp(10).toFloat() * if (topLeft) -1 else 1)
                .setStartDelay(0).setDuration(CLOSE_MS).start()
        }
        postDelayed({ if (!isOpen) menu.visibility = GONE }, CLOSE_MS)
    }

    private fun row(item: Item, index: Int): View {
        val surface = if (dark) Color.rgb(23, 23, 23) else Color.WHITE
        val border = if (dark) Color.argb(38, 255, 255, 255) else Color.rgb(229, 229, 229)
        val accent = if (dark) Color.rgb(250, 250, 250) else Color.rgb(23, 23, 23)
        fun pill(radius: Int) = GradientDrawable().apply {
            cornerRadius = dp(radius).toFloat()
            setColor(surface)
            setStroke(dp(1).coerceAtLeast(1), border)
        }

        val label = TextView(context).apply {
            text = item.label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            setTextColor(if (dark) Color.rgb(250, 250, 250) else Color.rgb(10, 10, 10))
            setPadding(dp(14), dp(8), dp(14), dp(8))
            maxLines = 1
            maxWidth = dp(260)
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
            background = pill(8)
            elevation = dp(4).toFloat()
        }
        val mini = IconView(item.icon, accent).apply {
            background = pill(10)
            elevation = dp(4).toFloat()
        }
        val miniSize = LinearLayout.LayoutParams(dp(44), dp(44))
        val labelSize = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        return LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            clipChildren = false
            clipToPadding = false
            // The little buttons line up with the middle of the big one.
            val edge = if (topLeft) dp(2) else dp(8)
            setPadding(if (topLeft) edge else dp(12), dp(5), if (topLeft) dp(12) else edge, dp(5))
            if (topLeft) {
                addView(mini, miniSize)
                addView(label, labelSize.apply { leftMargin = dp(12) })
            } else {
                addView(label, labelSize.apply { rightMargin = dp(12) })
                addView(mini, miniSize)
            }
            contentDescription = item.label
            setOnClickListener {
                if (!isOpen) return@setOnClickListener
                close()
                // After the menu is gone, so it is not in the picture of the page that slides away.
                postDelayed({ choose(index) }, CLOSE_MS + 20)
            }
        }
    }

    /** Draws an SVG path in the middle of a view. */
    private class Glyph(private val sizeFraction: Float) {
        private val matrix = Matrix()
        private val drawn = Path()

        fun draw(canvas: Canvas, icon: Icon?, width: Int, height: Int, paint: Paint) {
            val path = icon?.path ?: return
            val scale = minOf(width / icon.width, height / icon.height) * sizeFraction
            matrix.setScale(scale, scale)
            matrix.postTranslate((width - icon.width * scale) / 2f, (height - icon.height * scale) / 2f)
            path.transform(matrix, drawn)
            canvas.drawPath(drawn, paint)
        }
    }

    private inner class IconView(private val icon: Icon?, tint: Int) : View(context) {
        private val glyph = Glyph(0.46f)
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = tint }
        override fun onDraw(canvas: Canvas) = glyph.draw(canvas, icon, width, height, paint)
    }

    /** The button itself. */
    private inner class Fab : View(context) {
        private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
        private val ink = Paint(Paint.ANTI_ALIAS_FLAG)
        private val glyph = Glyph(0.44f)
        private var icon: Icon = PLUS
        private var iconData: String? = null
        private var opened = 0f
        private var animator: ValueAnimator? = null

        init {
            contentDescription = "Menu"
            elevation = dp(8).toFloat()
            isClickable = true
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) = outline.setRoundRect(0, 0, width, height, radius())
            }
        }

        /** A rounded square that turns into a circle while the menu is open. */
        private fun radius(): Float {
            val closed = dp(14).toFloat()
            return closed + (width / 2f - closed) * opened.coerceIn(0f, 1f)
        }

        fun applyTheme(palette: AppTheme.Palette) {
            ink.color = palette.primaryInk
            fill.color = palette.primary
            if (android.os.Build.VERSION.SDK_INT >= 28) {
                outlineSpotShadowColor = Color.BLACK
                outlineAmbientShadowColor = Color.BLACK
            }
            invalidate()
        }

        /** "width,height,path" of an SVG icon; null is the +. */
        fun setIcon(data: String?) {
            if (data == iconData) return
            iconData = data
            icon = parse(data) ?: PLUS
            invalidate()
        }

        private fun parse(data: String?): Icon? {
            val parts = data?.split(',', limit = 3)?.takeIf { it.size == 3 } ?: return null
            return Icon(parts[0].toFloatOrNull() ?: return null, parts[1].toFloatOrNull() ?: return null, parts[2])
        }

        fun setOpen(open: Boolean) {
            animator?.cancel()
            animator = ValueAnimator.ofFloat(opened, if (open) 1f else 0f).apply {
                duration = 300
                interpolator = if (open) OvershootInterpolator(1.2f) else EASE
                addUpdateListener {
                    opened = it.animatedValue as Float
                    invalidateOutline()
                    invalidate()
                }
                start()
            }
        }

        override fun onDraw(canvas: Canvas) {
            val r = radius()
            canvas.drawRoundRect(0f, 0f, width.toFloat(), height.toFloat(), r, r, fill)
            // Opening turns any icon into an x (the + turned by 45 degrees).
            val showPlus = icon === PLUS || opened > 0.5f
            canvas.save()
            canvas.rotate(45f * opened, width / 2f, height / 2f)
            if (!showPlus) canvas.rotate(-45f * opened, width / 2f, height / 2f)
            glyph.draw(canvas, if (showPlus) PLUS else icon, width, height, ink)
            canvas.restore()
        }

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouchEvent(event: MotionEvent): Boolean {
            if (event.actionMasked == MotionEvent.ACTION_DOWN) wake()
            return super.onTouchEvent(event)
        }
    }

    companion object {
        private const val SIZE = 60
        private const val CLOSE_MS = 160L
        private const val IDLE_MS = 3000L
        private const val IDLE_ALPHA = 0.4f
        private val EASE = PathInterpolator(0.2f, 0f, 0f, 1f)
        private val PLUS = Icon(256f, 256f, "M228,128a12,12,0,0,1-12,12H140v76a12,12,0,0,1-24,0V140H40a12,12,0,0,1,0-24h76V40a12,12,0,0,1,24,0v76h76A12,12,0,0,1,228,128Z")

        /** The answer of dial.js: [{label, icon: [width, height, path]}], or null. */
        fun parseItems(json: String?): List<Item> = try {
            val array = JSONArray(json ?: "[]")
            (0 until array.length()).map { i ->
                val item: JSONObject = array.getJSONObject(i)
                val icon = item.optJSONArray("icon")
                Item(
                    item.getString("label"),
                    icon?.let { Icon(it.getDouble(0).toFloat(), it.getDouble(1).toFloat(), it.getString(2)) },
                )
            }
        } catch (_: org.json.JSONException) {
            emptyList()
        }
    }
}
