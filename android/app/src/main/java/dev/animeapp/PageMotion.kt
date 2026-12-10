package dev.animeapp

import android.animation.ValueAnimator
import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.animation.PathInterpolator
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageView

/**
 * Animations between the app's pages. Moving two WebViews at once stutters, so the page that
 * leaves is replaced by a picture of itself (cheap to move) and only the new one is a real page.
 *
 * [host] holds the pages. Nothing moves when the phone has animations turned off.
 */
class PageMotion(private val activity: Activity, private val host: FrameLayout) {

    /** What lies above the pages (in the window) and must not be in their pictures. */
    var mask: () -> Rect? = { null }

    private val handler = Handler(Looper.getMainLooper())
    private val pictures = mutableListOf<ImageView>()
    private var generation = 0

    private class Wait(val view: WebView, val url: String, val run: () -> Unit)
    private var wait: Wait? = null

    private val enabled get() = ValueAnimator.areAnimatorsEnabled() && host.isShown && host.width > 0 && host.height > 0

    /** Ends what is still moving or waiting. */
    fun finish() {
        generation++
        val cut = wait
        wait = null
        cut?.run?.invoke()
        for (picture in pictures) {
            picture.animate().cancel()
            host.removeView(picture)
        }
        pictures.clear()
    }

    /** Runs [run] once [url] has loaded and looks finished in [view] (or after [timeoutMs]). */
    fun whenLoaded(view: WebView, url: String, timeoutMs: Long = 2500, run: () -> Unit) {
        val mine = Wait(view, url.substringBefore('?'), run)
        wait = mine
        handler.postDelayed({ fire(mine) }, timeoutMs)
    }

    /** From WebViewClient.onPageFinished. */
    fun pageLoaded(view: WebView, url: String) {
        val current = wait ?: return
        if (view === current.view && url.substringBefore('?') == current.url) checkLook(current)
    }

    /** ttsu's pages get the app's look from their scripts, a moment after they have loaded. */
    private fun checkLook(current: Wait) {
        if (wait !== current) return
        current.view.evaluateJavascript(LOOKS_READY) { ready ->
            if (wait !== current) return@evaluateJavascript
            if (ready == "true") whenDrawn(current.view) { handler.postDelayed({ fire(current) }, SETTLE_MS) }
            else handler.postDelayed({ checkLook(current) }, 40)
        }
    }

    /** A loaded page may not be on screen yet: the previous one is still drawn for a moment. */
    private fun whenDrawn(view: WebView, run: () -> Unit) {
        if (!view.isShown) return run() // hidden pages are not drawn
        view.postVisualStateCallback(0, object : WebView.VisualStateCallback() {
            override fun onComplete(requestId: Long) = run()
        })
    }

    private fun fire(done: Wait) {
        if (wait !== done) return
        wait = null
        done.run()
    }

    /** Opens [url] in [view], which is on screen: deeper ([forward]) or back. */
    fun open(view: WebView, url: String, forward: Boolean) {
        finish()
        val mine = generation
        takePicture { picture ->
            if (mine != generation) return@takePicture
            view.loadUrl(url)
            if (picture == null) return@takePicture
            show(picture)
            picture.isClickable = true // no taps on the page underneath until it is there
            whenLoaded(view, url) { if (picture in pictures && mine == generation) swap(view, picture, forward) }
        }
    }

    /** Keeps a picture of the page in front while [run] changes it; the next [finish] removes it. */
    fun holdStill(run: () -> Unit) {
        val mine = generation
        takePicture { picture ->
            if (picture != null && mine == generation) {
                show(picture)
                picture.isClickable = true
            }
            run()
        }
    }

    /** The picture drifts off and fades; the page comes the last bit from the other side. */
    private fun swap(view: View, picture: ImageView, forward: Boolean) {
        val shift = host.resources.displayMetrics.density * SHIFT_DP * if (forward) 1 else -1
        picture.isClickable = false
        picture.animate().translationX(-shift).alpha(0f).setDuration(FADE_MS).setInterpolator(EASE)
            .withEndAction { remove(picture) }.start()
        view.animate().cancel()
        view.translationX = shift
        view.animate().translationX(0f).setDuration(MOVE_MS).setInterpolator(EASE).withEndAction(null).start()
    }

    /**
     * Another tab: [incoming] slides in over a picture of the page shown now, which drifts the
     * same way more slowly. [show] makes [incoming] visible; [done] tidies up at the end.
     */
    fun slide(incoming: View, fromRight: Boolean, show: () -> Unit, done: () -> Unit) {
        finish()
        val mine = generation
        takePicture { picture ->
            incoming.animate().cancel()
            if (picture == null || mine != generation) {
                incoming.translationX = 0f
                show()
                done()
                return@takePicture
            }
            val width = host.width.toFloat() * if (fromRight) 1 else -1
            // The picture replaces the old page, which would shine through it.
            for (i in 0 until host.childCount) host.getChildAt(i).let { if (it !== incoming) it.visibility = View.INVISIBLE }
            show(picture)
            incoming.translationX = width
            show()
            incoming.bringToFront()
            picture.animate().translationX(-width * 0.25f).alpha(0.4f).setDuration(SLIDE_MS).setInterpolator(EASE).start()
            incoming.animate().translationX(0f).setDuration(SLIDE_MS).setInterpolator(EASE).withEndAction {
                remove(picture)
                done()
            }.start()
        }
    }

    /** Shows or hides the bottom bar; its room on screen changes at once, only its looks move. */
    fun setBarVisible(bar: View, overlay: FrameLayout, visible: Boolean) {
        if (visible == (bar.visibility == View.VISIBLE)) return
        bar.animate().cancel()
        bar.alpha = 1f
        bar.translationY = 0f
        if (!ValueAnimator.areAnimatorsEnabled() || bar.width == 0 || bar.height == 0) {
            bar.visibility = if (visible) View.VISIBLE else View.GONE
            return
        }
        if (visible) {
            bar.visibility = View.VISIBLE
            bar.alpha = 0f
            bar.translationY = bar.height.toFloat()
            bar.animate().translationY(0f).alpha(1f).setDuration(MOVE_MS).setInterpolator(EASE).start()
            return
        }
        val bitmap = Bitmap.createBitmap(bar.width, bar.height, Bitmap.Config.ARGB_8888)
        bar.draw(Canvas(bitmap))
        val at = IntArray(2).also(bar::getLocationInWindow)
        val origin = IntArray(2).also(overlay::getLocationInWindow)
        val picture = ImageView(activity).apply {
            setImageBitmap(bitmap)
            translationX = (at[0] - origin[0]).toFloat()
            translationY = (at[1] - origin[1]).toFloat()
        }
        overlay.addView(picture, FrameLayout.LayoutParams(bitmap.width, bitmap.height))
        bar.visibility = View.GONE
        picture.animate().translationYBy(bar.height.toFloat()).alpha(0f).setDuration(FADE_MS).setInterpolator(EASE)
            .withEndAction { overlay.removeView(picture) }.start()
    }

    private fun show(picture: ImageView) {
        pictures += picture
        val bitmap = (picture.drawable as android.graphics.drawable.BitmapDrawable).bitmap
        host.addView(picture, FrameLayout.LayoutParams(bitmap.width, bitmap.height))
    }

    private fun remove(picture: ImageView) {
        pictures -= picture
        (picture.parent as? ViewGroup)?.removeView(picture)
    }

    /** A picture of what [host] shows now; null if there is none (or animations are off). */
    private fun takePicture(done: (ImageView?) -> Unit) {
        if (!enabled) return done(null)
        val at = IntArray(2).also(host::getLocationInWindow)
        val area = Rect(at[0], at[1], at[0] + host.width, at[1] + host.height)
        val hole = mask()?.apply { offset(-at[0], -at[1]) }
        try {
            val bitmap = Bitmap.createBitmap(host.width, host.height, Bitmap.Config.ARGB_8888)
            val patch = hole?.let(::drawPart)
            PixelCopy.request(activity.window, area, bitmap, { result ->
                if (result == PixelCopy.SUCCESS) {
                    if (hole != null && patch != null) {
                        Canvas(bitmap).drawBitmap(patch, hole.left.toFloat(), hole.top.toFloat(), null)
                        patch.recycle()
                    }
                    done(ImageView(activity).apply { setImageBitmap(bitmap) })
                } else {
                    done(null)
                }
            }, handler)
        } catch (_: IllegalArgumentException) {
            done(null)
        } catch (_: OutOfMemoryError) {
            done(null)
        }
    }

    /** The pages in [area], without what lies above them; drawing it all this way is slow. */
    private fun drawPart(area: Rect): Bitmap? {
        if (!area.intersect(0, 0, host.width, host.height)) return null
        val part = Bitmap.createBitmap(area.width(), area.height(), Bitmap.Config.ARGB_8888)
        val canvas = Canvas(part)
        canvas.translate(-area.left.toFloat(), -area.top.toFloat())
        host.draw(canvas)
        return part
    }

    private companion object {
        const val SHIFT_DP = 64
        const val SETTLE_MS = 140L
        const val LOOKS_READY = "!location.host.startsWith('appassets') || document.body.classList.contains('animeapp-dark-ui')"
        const val FADE_MS = 220L
        const val MOVE_MS = 360L
        const val SLIDE_MS = 380L

        /** Starts quickly and settles softly. */
        val EASE = PathInterpolator(0.2f, 0f, 0f, 1f)
    }
}
