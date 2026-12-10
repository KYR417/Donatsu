package dev.animeapp

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/** The app's main pages, in the order they sit on the bottom bar. */
enum class AppPage { PLAYER, READER, USER }

/**
 * The bar at the bottom of the main screen: Player, Reader and User (all settings).
 * Shown everywhere except while reading a book.
 */
class BottomNav(private val context: Context, private val onSelect: (AppPage) -> Unit) {

    val view = LinearLayout(context)
    private val items = mutableMapOf<AppPage, Pair<ImageView, TextView>>()

    var selected = AppPage.READER
        private set

    init {
        view.orientation = LinearLayout.HORIZONTAL
        view.setBackgroundColor(BAR_COLOR)
        view.elevation = dp(8).toFloat()
        addItem(AppPage.PLAYER, R.drawable.ic_nav_player, "Player")
        addItem(AppPage.READER, R.drawable.ic_nav_reader, "Reader")
        addItem(AppPage.USER, R.drawable.ic_nav_user, "User")
        select(AppPage.READER)
    }

    private fun dp(value: Int) = (value * context.resources.displayMetrics.density).toInt()

    private fun addItem(page: AppPage, icon: Int, label: String) {
        val item = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            isClickable = true
            isFocusable = true
            contentDescription = label
            val ripple = TypedValue()
            context.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, ripple, true)
            setBackgroundResource(ripple.resourceId)
            setOnClickListener { if (page != selected) onSelect(page) }
        }
        val image = ImageView(context).apply { setImageResource(icon) }
        val text = TextView(context).apply {
            this.text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            gravity = Gravity.CENTER
        }
        item.addView(image, LinearLayout.LayoutParams(dp(26), dp(26)))
        item.addView(text, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        view.addView(item, LinearLayout.LayoutParams(0, dp(60), 1f))
        items[page] = image to text
    }

    /** Highlights [page] (doesn't switch pages by itself). */
    fun select(page: AppPage) {
        selected = page
        for ((itemPage, views) in items) {
            val color = if (itemPage == page) ACTIVE_COLOR else IDLE_COLOR
            views.first.imageTintList = ColorStateList.valueOf(color)
            views.second.setTextColor(color)
        }
    }

    companion object {
        /** Same grey as ttsu's top bar. */
        val BAR_COLOR = Color.rgb(55, 65, 81)
        private val IDLE_COLOR = Color.rgb(156, 163, 175)
        /** The app's accent (blue-300), like the selected options in the Player and Settings. */
        private val ACTIVE_COLOR = Color.rgb(147, 197, 253)

        /** The Player page: a top bar with "Local media", and asbplayer ([content]) below. */
        fun playerPage(context: Context, content: View, onLocalMedia: () -> Unit): View {
            val density = context.resources.displayMetrics.density
            fun dp(value: Int) = (value * density).toInt()

            val topBar = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundColor(BAR_COLOR)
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
                    ImageView(context).apply { setImageResource(R.drawable.ic_local_media) },
                    LinearLayout.LayoutParams(dp(26), dp(26)),
                )
                addView(TextView(context).apply {
                    text = "Local media"
                    setTextColor(Color.WHITE)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
                    setPadding(dp(10), 0, 0, 0)
                })
            }
            topBar.addView(localMedia, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)))
            localMedia.setOnClickListener { onLocalMedia() }

            return LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundColor(Color.rgb(17, 24, 39))
                addView(topBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)))
                addView(content, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            }
        }
    }
}
