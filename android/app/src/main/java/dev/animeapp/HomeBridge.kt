package dev.animeapp

import android.content.ClipboardManager
import android.content.Context
import android.webkit.JavascriptInterface

/**
 * What the Home tab (assets/player/home.html) asks of the app: opening a video, a book or a word
 * in the dictionary, and the facts other pages keep (books and reading statistics live in
 * ttsu's database, the list of dictionaries in Yomitan's). Those pages answer through [Answers].
 */
class HomeBridge(private val context: Context, private val actions: Actions) {

    interface Actions {
        /** Asks the Reader and the Player for their facts; they come back through `homeAnswer`. */
        fun askPages()
        fun openVideo(id: String)
        fun openBook(id: Int)
        fun openTab(page: AppPage)
        fun search(text: String)
    }

    @JavascriptInterface
    fun ask() = actions.askPages()

    @JavascriptInterface
    fun openVideo(id: String) = actions.openVideo(id)

    @JavascriptInterface
    fun openBook(id: Int) = actions.openBook(id)

    /** "watch" or "read". */
    @JavascriptInterface
    fun openTab(name: String) = actions.openTab(if (name == "read") AppPage.READER else AppPage.PLAYER)

    @JavascriptInterface
    fun search(text: String) = actions.search(text)

    /** The copied text, or "". Android only gives it to the app on screen. */
    @JavascriptInterface
    fun clipboard(): String {
        val clipboard = context.getSystemService(ClipboardManager::class.java)
        return clipboard?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty().trim().take(500)
    }

    /** In the Reader and the Player: hands their facts to the Home tab. */
    class Answers(private val onAnswer: (kind: String, json: String) -> Unit) {
        @JavascriptInterface
        fun give(kind: String, json: String) = onAnswer(kind, json)
    }

    companion object {
        const val JS_NAME = "AnimeAppHome"
        const val ANSWERS_JS_NAME = "AnimeAppHomeAnswers"

        /** For the Player page, which has a Yomitan of its own. */
        const val DICTIONARIES_SCRIPT =
            "window.animeappYomitan && animeappYomitan.api('getDictionaryInfo')" +
                ".then((list) => AnimeAppHomeAnswers.give('dictionaries', String(list.length))).catch(() => {});"

        /** The dictionary's search page: without Yomitan's clipboard switch, and clear of the bottom bar. */
        const val SEARCH_STYLE =
            "(function(){var s=document.createElement('style');s.textContent='" +
                "#search-option-clipboard-monitor-container,#search-settings-button{display:none!important}" +
                ".content-body-inner{padding-bottom:96px!important}" +
                "';document.head.append(s);})();"
    }
}
