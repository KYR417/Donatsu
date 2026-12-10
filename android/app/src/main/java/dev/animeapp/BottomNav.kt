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
enum class AppPage { PLAYER, READER, USER }

/**
 * The floating bar at the bottom of the main screen: Player, Reader and User (all settings).
 * A rounded pill with a highlight behind the current tab; tap a tab, or slide a finger along
 * the bar and the highlight follows it (the page switches when the finger lifts).
 * Shown everywhere except while reading a book.
 */
class BottomNav(private val context: Context, private val onSelect: (AppPage) -> Unit) {

    private val pill = Pill()

    /** The bar's slot at the bottom of the screen (transparent; the pill floats inside it). */
    val view: FrameLayout = FrameLayout(context).apply {
        clipChildren = false
        clipToPadding = false
        setPadding(dp(16), dp(2), dp(16), dp(8))
        addView(pill, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(58), Gravity.CENTER_HORIZONTAL))
    }

    var selected = AppPage.READER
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
        pill.highlight.color = Color.argb(if (palette.dark) 46 else 30, Color.red(activeColor), Color.green(activeColor), Color.blue(activeColor))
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
        private var hover = AppPage.READER

        init {
            orientation = HORIZONTAL
            setWillNotDraw(false)
            elevation = dp(6).toFloat()
            setPadding(dp(6), 0, dp(6), 0)
            addItem(AppPage.PLAYER, R.drawable.ic_nav_player, "Player")
            addItem(AppPage.READER, R.drawable.ic_nav_reader, "Reader")
            addItem(AppPage.USER, R.drawable.ic_nav_user, "User")
        }

        private fun addItem(page: AppPage, icon: Int, label: String) {
            val item = LinearLayout(context).apply {
                orientation = VERTICAL
                gravity = Gravity.CENTER
                contentDescription = label
                importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
            }
            val image = ImageView(context).apply { setImageResource(icon) }
            val text = TextView(context).apply {
                this.text = label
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

        private val itemWidth get() = (width - paddingLeft - paddingRight) / 3f
        private fun centerOf(page: AppPage) = paddingLeft + itemWidth * (page.ordinal + 0.5f)
        private fun pageAt(x: Float): AppPage {
            val index = ((x - paddingLeft) / itemWidth).toInt().coerceIn(0, 2)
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
                        center = event.x.coerceIn(centerOf(AppPage.PLAYER), centerOf(AppPage.USER))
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
                    if (target != selected) {
                        onSelect(target) // switches the page and calls select(target)
                    } else {
                        tint(selected)
                        slideTo(selected)
                    }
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
        private const val TOP_BAR = "animeapp-top-bar"
        private const val TOP_LABEL = "animeapp-top-label"
        private const val TOP_ICON = "animeapp-top-icon"

        /** Colours the Player page made by [playerPage] for the current theme. */
        fun applyTheme(playerPage: View, palette: AppTheme.Palette) {
            playerPage.setBackgroundColor(palette.page)
            playerPage.findViewWithTag<View>(TOP_BAR)?.setBackgroundColor(palette.bar)
            playerPage.findViewWithTag<TextView>(TOP_LABEL)?.setTextColor(palette.text)
            playerPage.findViewWithTag<ImageView>(TOP_ICON)?.imageTintList = ColorStateList.valueOf(palette.text)
        }

        /** The Player page: a top bar with "Local media", and asbplayer ([content]) below. */
        fun playerPage(context: Context, content: View, onLocalMedia: () -> Unit): View {
            val density = context.resources.displayMetrics.density
            fun dp(value: Int) = (value * density).toInt()

            val topBar = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                tag = TOP_BAR
                elevation = dp(4).toFloat()
                setPadding(dp(8), 0, dp(8), 0)
            }
            val localMedia = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                isClickable = true
                isFocusable = true
                contentDescription = "Local media"
                setPadding(dp(10), 0, dp(14), 0)
                val ripple = TypedValue()
                context.theme.resolveAttribute(android.R.attr.selectableItemBackground, ripple, true)
                setBackgroundResource(ripple.resourceId)
                addView(
                    ImageView(context).apply {
                        setImageResource(R.drawable.ic_local_media)
                        tag = TOP_ICON
                    },
                    LinearLayout.LayoutParams(dp(26), dp(26)),
                )
                addView(TextView(context).apply {
                    text = "Local media"
                    tag = TOP_LABEL
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
                    setPadding(dp(10), 0, 0, 0)
                })
            }
            topBar.addView(localMedia, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)))
            localMedia.setOnClickListener { onLocalMedia() }

            return LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                addView(topBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)))
                addView(content, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            }
        }
    }
}
