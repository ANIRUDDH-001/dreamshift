package dev.taskdesk.mobile.autofill

import android.app.assist.AssistStructure
import android.text.InputType
import android.view.View
import android.view.autofill.AutofillId

/**
 * The fields of a screen to fill (autofill's AssistStructure): usernames, passwords and one-time codes, and the web
 * page's domain when a browser names one. The rules are plain (`kindOf`, tested in AutofillFieldsTest): the field's
 * own autofill hints first, then the HTML input's type and autocomplete, then the input type, then its id and hint.
 */
data class Fields(
    val username: List<AutofillId> = emptyList(),
    val password: List<AutofillId> = emptyList(),
    val otp: List<AutofillId> = emptyList(),
    val webDomain: String? = null,
    val pkg: String? = null,
    /** A username field that says so itself (autofill hint, HTML autocomplete), not only by its words. */
    val strongUser: Boolean = false,
    /** What the fields hold now (a save request's screen): the typed username and password. */
    val values: Map<AutofillId, String> = emptyMap(),
) {
    /** The first username and password typed into this screen, for saving. */
    val typedUser: String? get() = username.firstNotNullOfOrNull { values[it]?.takeIf(String::isNotBlank) }
    val typedPassword: String? get() = password.firstNotNullOfOrNull { values[it]?.takeIf(String::isNotEmpty) }

    val all: List<AutofillId> get() = username + password + otp
    /**
     * Worth offering logins: a password or one-time code field, or a username field that declares itself (a sign-in
     * page's first step). A lone email field found only by its words (a contact form, a newsletter box) is not.
     */
    val fillable: Boolean get() = worthOffering(username.isNotEmpty(), password.isNotEmpty(), otp.isNotEmpty(), strongUser)
    /** A code page (2-Step Verification): only one-time code fields, so only logins with a code are offered. */
    val codeOnly: Boolean get() = FillMemory.codeOnly(username.isNotEmpty(), password.isNotEmpty(), otp.isNotEmpty())

    enum class Kind { USERNAME, PASSWORD, OTP, NONE }

    companion object {
        private val USER_WORDS = listOf("user", "email", "e-mail", "login", "account", "benutzer", "identifier", "phone", "kunden", "nutzer", "konto", "mitglied", "member", "customer", "mobile", "tel")
        // "totp" also covers Google's 2-Step Verification field `totpPin`.
        private val OTP_WORDS = listOf("otp", "one-time", "onetime", "2fa", "totp", "mfa", "verification-code", "verificationcode", "authcode", "bestätigungscode", "einmalcode", "smstan", "tan", "verify")
        /** "pin" only as a word of its own ("pin", "pin-code", "Pin"), never inside one ("shipping", "spinner"). */
        private val PIN_WORD = Regex("(^|[^a-z])pin([^a-z]|$)")
        private val SKIP_WORDS = listOf("search", "captcha", "promo", "coupon", "zip", "postal")

        /**
         * What one text field is. `hints`: its autofill hints; `html`: the HTML input's attributes (type, autocomplete,
         * name, id); `inputType`; `words`: its id entry, hint text and content description.
         */
        fun kindOf(hints: List<String>, html: Map<String, String>, inputType: Int, words: String): Kind {
            val h = hints.map { it.lowercase() }
            if (h.any { it.contains("password") }) return Kind.PASSWORD
            if (h.any { it.contains("otp") || it.contains("one-time") || it == "smsotpcode" || it.contains("2faappotpcode") }) return Kind.OTP
            if (h.any { it == View.AUTOFILL_HINT_USERNAME.lowercase() || it == View.AUTOFILL_HINT_EMAIL_ADDRESS.lowercase() || it == "email" || it.contains("username") }) return Kind.USERNAME
            val type = html["type"]?.lowercase()
            val auto = html["autocomplete"]?.lowercase().orEmpty()
            if (type == "password" || auto.contains("current-password") || auto.contains("new-password")) return Kind.PASSWORD
            if (auto.contains("one-time-code")) return Kind.OTP
            if (auto.contains("username") || auto.split(' ').contains("email") || type == "email") return Kind.USERNAME
            if (type != null && type !in setOf("text", "email", "tel", "number", "")) return Kind.NONE
            val cls = inputType and InputType.TYPE_MASK_CLASS
            val variation = inputType and InputType.TYPE_MASK_VARIATION
            if (cls == InputType.TYPE_CLASS_TEXT && variation in setOf(InputType.TYPE_TEXT_VARIATION_PASSWORD, InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD, InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD)) return Kind.PASSWORD
            if (cls == InputType.TYPE_CLASS_NUMBER && variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD) return Kind.PASSWORD
            val w = (words + " " + (html["name"] ?: "") + " " + (html["id"] ?: "")).lowercase()
            if (SKIP_WORDS.any { w.contains(it) }) return Kind.NONE
            if (w.contains("password") || w.contains("passwort") || w.contains("passwd")) return Kind.PASSWORD
            if (OTP_WORDS.any { w.contains(it) } || PIN_WORD.containsMatchIn(w)) return Kind.OTP
            if (cls == InputType.TYPE_CLASS_TEXT && variation in setOf(InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS, InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS)) return Kind.USERNAME
            if (USER_WORDS.any { w.contains(it) }) return Kind.USERNAME
            return Kind.NONE
        }

        fun worthOffering(user: Boolean, password: Boolean, otp: Boolean, strongUser: Boolean): Boolean =
            password || otp || (user && strongUser)

        /**
         * The login of a save request that spans screens (a username page, then a password page): the username from
         * the first screen that has one, the password from the last. Null without a password.
         */
        fun loginOf(screens: List<Pair<String?, String?>>): Pair<String, String>? {
            val pw = screens.lastOrNull { it.second != null }?.second ?: return null
            return (screens.firstNotNullOfOrNull { it.first } ?: "") to pw
        }

        /** A username field by its own declaration: autofill hints or HTML autocomplete (never type=email alone). */
        fun declaresUser(hints: List<String>, html: Map<String, String>): Boolean {
            val h = hints.map { it.lowercase() }
            if (h.any { it == View.AUTOFILL_HINT_USERNAME.lowercase() || it.contains("username") }) return true
            val auto = html["autocomplete"]?.lowercase().orEmpty().split(' ')
            return "username" in auto || "webauthn" in auto
        }

        fun parse(structure: AssistStructure): Fields {
            val user = mutableListOf<AutofillId>()
            val pass = mutableListOf<AutofillId>()
            val otp = mutableListOf<AutofillId>()
            // Text fields in screen order, for a username without hints right before the first password.
            val texts = mutableListOf<Pair<AutofillId, Kind>>()
            var domain: String? = null
            var strong = false
            val values = mutableMapOf<AutofillId, String>()
            fun walk(n: AssistStructure.ViewNode) {
                if (domain == null) n.webDomain?.takeIf { it.isNotBlank() }?.let { domain = it }
                val id = n.autofillId
                if (id != null && n.autofillType == View.AUTOFILL_TYPE_TEXT && n.visibility == View.VISIBLE) {
                    val html = n.htmlInfo?.takeIf { it.tag.equals("input", true) }?.attributes.orEmpty().associate { it.first.lowercase() to (it.second ?: "") }
                    val words = listOfNotNull(n.idEntry, n.hint?.toString(), n.contentDescription?.toString()).joinToString(" ")
                    val k = kindOf(n.autofillHints?.toList().orEmpty(), html, n.inputType, words)
                    when (k) {
                        Kind.USERNAME -> { user += id; if (declaresUser(n.autofillHints?.toList().orEmpty(), html)) strong = true }
                        Kind.PASSWORD -> pass += id
                        Kind.OTP -> otp += id
                        Kind.NONE -> {}
                    }
                    texts += id to k
                    n.autofillValue?.takeIf { it.isText }?.textValue?.toString()?.let { values[id] = it }
                }
                for (i in 0 until n.childCount) walk(n.getChildAt(i))
            }
            for (i in 0 until structure.windowNodeCount) walk(structure.getWindowNodeAt(i).rootViewNode)
            if (user.isEmpty() && pass.isNotEmpty()) {
                val first = texts.indexOfFirst { it.second == Kind.PASSWORD }
                texts.take(first).lastOrNull { it.second == Kind.NONE }?.let { user += it.first }
            }
            return Fields(user, pass, otp, domain, structure.activityComponent?.packageName, strong, values)
        }
    }
}
