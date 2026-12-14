package dev.animeapp

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.animation.OvershootInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.sin

/** The app's main pages, in the order they sit on the bottom bar. */
enum class AppPage { HOME, PLAYER, READER, USER }

/**
 * The floating bar at the bottom of the main screen: Home, Player, Reader and User (all settings).
 * A rounded pill with a highlight behind the current tab; tap a tab, or slide a finger along
 * the bar and the highlight follows it (the page switches when the finger lifts).
 * It floats over the pages: it goes while the user scrolls down, watches or reads a book.
 * [onSelect]: a tab was tapped, also when it is the current one.
 */
class BottomNav(private val context: Context, private val onSelect: (AppPage) -> Unit) {

    private val pill = Pill()

    /** The bar's slot at the bottom of the screen (transparent; the pill floats inside it). */
    val view: FrameLayout = FrameLayout(context).apply {
        clipChildren = false
        clipToPadding = false
        setPadding(dp(16), dp(8), dp(16), dp(8))
        addView(pill, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(58), Gravity.CENTER_HORIZONTAL))
    }

    var selected = AppPage.HOME
        private set

    private var idleColor = Color.rgb(148, 163, 184)
    private var activeColor = Color.rgb(147, 197, 253)

    init {
        pill.tint(selected)
    }

    private fun dp(value: Int) = (value * context.resources.displayMetrics.density).toInt()

    /** Highlights [page] and slides the highlight there (doesn't switch pages by itself). */
    fun select(page: AppPage) {
        val changed = page != selected
        selected = page
        pill.tint(page)
        pill.slideTo(page)
        if (changed) pill.bounce(page)
    }

    /** The tabs' names, in the app's language. */
    fun applyLanguage(language: AppLanguage) {
        pill.setLabel(AppPage.HOME, language.pick("Beranda", "Home", "ホーム"))
        pill.setLabel(AppPage.PLAYER, language.pick("Tonton", "Watch", "見る"))
        pill.setLabel(AppPage.READER, language.pick("Baca", "Read", "読む"))
        pill.setLabel(AppPage.USER, language.pick("Setelan", "Settings", "設定"))
    }

    /** Colours of the current theme (see AppTheme). */
    fun applyTheme(palette: AppTheme.Palette) {
        idleColor = palette.idle
        activeColor = palette.active
        pill.background = GradientDrawable().apply {
            cornerRadius = dp(32).toFloat()
            setColor(palette.bar)
            setStroke(
                dp(1).coerceAtLeast(1),
                if (palette.dark) Color.argb(28, 255, 255, 255) else Color.argb(20, 15, 23, 42),
            )
        }
        pill.highlight.color = palette.accent
        pill.tint(selected)
        pill.invalidate()
    }

    @SuppressLint("ViewConstructor")
    private inner class Pill : LinearLayout(context) {
        private val items = mutableMapOf<AppPage, Pair<ImageView, TextView>>()
        val highlight = Paint(Paint.ANTI_ALIAS_FLAG)
        private val rect = RectF()
        private val slop = ViewConfiguration.get(context).scaledTouchSlop
        private val maxWidth = dp(440)

        private var center = -1f // highlight centre, in px
        private var stretch = 1f // > 1 while sliding: the highlight widens a little
        private var pressed = 1f // grows a little while a finger is on the bar
        private var animator: ValueAnimator? = null

        private var downX = 0f
        private var dragging = false
        private var hover = AppPage.HOME

        init {
            orientation = HORIZONTAL
            setWillNotDraw(false)
            elevation = dp(6).toFloat()
            setPadding(dp(6), 0, dp(6), 0)
            addItem(AppPage.HOME, R.drawable.ic_nav_home)
            addItem(AppPage.PLAYER, R.drawable.ic_nav_player)
            addItem(AppPage.READER, R.drawable.ic_nav_reader)
            addItem(AppPage.USER, R.drawable.ic_nav_settings)
        }

        private fun addItem(page: AppPage, icon: Int) {
            val item = LinearLayout(context).apply {
                orientation = VERTICAL
                gravity = Gravity.CENTER
                importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
            }
            val image = ImageView(context).apply { setImageResource(icon) }
            val text = TextView(context).apply {
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                gravity = Gravity.CENTER
            }
            item.addView(image, LayoutParams(dp(24), dp(24)))
            item.addView(text, LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            addView(item, LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
            items[page] = image to text
        }

        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val width = min(MeasureSpec.getSize(widthMeasureSpec), maxWidth)
            super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), heightMeasureSpec)
        }

        override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
            super.onSizeChanged(w, h, oldw, oldh)
            animator?.cancel()
            center = centerOf(selected)
            stretch = 1f
        }

        private val itemWidth get() = (width - paddingLeft - paddingRight) / AppPage.entries.size.toFloat()
        private fun centerOf(page: AppPage) = paddingLeft + itemWidth * (page.ordinal + 0.5f)
        private fun pageAt(x: Float): AppPage {
            val index = ((x - paddingLeft) / itemWidth).toInt().coerceIn(0, AppPage.entries.lastIndex)
            return AppPage.entries[index]
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            if (width == 0 || center < 0) return
            val half = (itemWidth - dp(10)) / 2f * stretch * pressed
            val vertical = dp(6) * (2f - pressed)
            rect.set(center - half, vertical, center + half, height - vertical)
            val radius = rect.height() / 2f
            canvas.drawRoundRect(rect, radius, radius, highlight)
        }

        fun setLabel(page: AppPage, label: String) {
            val text = items.getValue(page).second
            text.text = label
            (text.parent as View).contentDescription = label
        }

        fun tint(page: AppPage) {
            for ((itemPage, views) in items) {
                val color = if (itemPage == page) activeColor else idleColor
                views.first.imageTintList = ColorStateList.valueOf(color)
                views.second.setTextColor(color)
            }
        }

        /** The icon of [page] gives a small hop. */
        fun bounce(page: AppPage) {
            val icon = items[page]?.first ?: return
            icon.animate().cancel()
            icon.scaleX = 0.8f
            icon.scaleY = 0.8f
            icon.animate().scaleX(1f).scaleY(1f).setDuration(320)
                .setInterpolator(OvershootInterpolator(3f)).start()
        }

        fun slideTo(page: AppPage) {
            if (width == 0) return
            animator?.cancel()
            val from = center
            val to = centerOf(page)
            val fromPressed = pressed
            animator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 360
                interpolator = OvershootInterpolator(1.1f)
                addUpdateListener {
                    val t = it.animatedValue as Float
                    val linear = it.animatedFraction
                    center = from + (to - from) * t
                    stretch = 1f + 0.22f * sin(PI * linear).toFloat() * (abs(to - from) / itemWidth).coerceAtMost(1f)
                    pressed = fromPressed + (1f - fromPressed) * linear
                    invalidate()
                }
                start()
            }
        }

        override fun onInterceptTouchEvent(event: MotionEvent) = true

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouchEvent(event: MotionEvent): Boolean {
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.x
                    dragging = false
                    hover = pageAt(event.x)
                    parent?.requestDisallowInterceptTouchEvent(true)
                    animator?.cancel()
                    animator = ValueAnimator.ofFloat(pressed, 1.06f).apply {
                        duration = 140
                        addUpdateListener { pressed = it.animatedValue as Float; invalidate() }
                        start()
                    }
                }
                MotionEvent.ACTION_MOVE -> {
                    if (!dragging && abs(event.x - downX) > slop) {
                        dragging = true
                        animator?.cancel()
                    }
                    if (dragging) {
                        center = event.x.coerceIn(centerOf(AppPage.entries.first()), centerOf(AppPage.entries.last()))
                        stretch = 1f
                        val page = pageAt(event.x)
                        if (page != hover) {
                            hover = page
                            tint(page)
                            performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                        }
                        invalidate()
                    }
                }
                MotionEvent.ACTION_UP -> {
                    val target = pageAt(event.x)
                    if (!dragging) performClick()
                    if (target == selected) {
                        tint(selected)
                        slideTo(selected)
                    }
                    onSelect(target) // switches the page and calls select(target)
                }
                MotionEvent.ACTION_CANCEL -> {
                    tint(selected)
                    slideTo(selected)
                }
            }
            return true
        }

        override fun performClick(): Boolean {
            super.performClick()
            return true
        }
    }

    companion object {
        /** Colours the Player page made by [playerPage] for the current theme. */
        fun applyTheme(playerPage: View, palette: AppTheme.Palette) {
            playerPage.setBackgroundColor(palette.page)
        }

        /** The Player page: the Player WebView filling the page (adding a video is in its + button). */
        fun playerPage(context: Context, content: View): View =
            FrameLayout(context).apply {
                addView(content, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            }
    }
}
