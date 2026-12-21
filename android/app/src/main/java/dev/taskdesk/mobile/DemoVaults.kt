package dev.taskdesk.mobile

import dev.taskdesk.mobile.secure.Crypto
import dev.taskdesk.mobile.vault.PwCard
import dev.taskdesk.mobile.vault.PwEdit
import dev.taskdesk.mobile.vault.PwKeys
import dev.taskdesk.mobile.vault.PwPasskey
import dev.taskdesk.mobile.vault.WebAuthn
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.Base64

/**
 * Demo only (`--ez demoLists true`, the store screenshots): Dreamshift's own vaults with example items that really open,
 * so Settings › Passwords and keys, All Items, a vault and an item's read view can be shown without a server. Each
 * vault gets a P-256 key made at run time in memory (never on disk, never in the repo); its fields are sealed to it
 * with the app's own [PwKeys.sealField], exactly like the server's. The vaults' `keep` carries [KID], which no real
 * key code can be (those are XXXX-XXXX-XXXX-XXXX), and `Passwords.unlock` hands out these keys only while the current
 * pairing is the demo ([forDemo]); a real pairing never reaches them. Example data only, no real people.
 */
internal object DemoVaults {
    const val PERSON = "demo"
    /** The demo vaults' `keep.kid`: not a key code, so a real vault never matches it. */
    const val KID = "demo-only"

    private val random = SecureRandom()
    /** slug → (vault token, public key x9.63 base64), made once per process. */
    private val keys = mutableMapOf<String, Pair<String, String>>()
    private var made: List<Map<String, Any?>>? = null
    /** "slug/id" → favorite, as the person set it in the demo. */
    private val favorites = mutableMapOf<String, Boolean>()

    private fun b64u(b: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(b)
    private fun be32(n: BigInteger): ByteArray = n.toByteArray().let { a -> if (a.size > 32) a.copyOfRange(a.size - 32, a.size) else ByteArray(32 - a.size) + a }

    private fun key(slug: String): Pair<String, String> = synchronized(this) {
        keys.getOrPut(slug) {
            val kp = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1"), random) }.generateKeyPair()
            val k = b64u(be32((kp.private as ECPrivateKey).s))
            val token = "tdv_" + b64u("""{"p":"$PERSON","v":"$slug","k":"$k"}""".toByteArray())
            token to Crypto.b64(Crypto.x963(kp.public as ECPublicKey))
        }
    }

    /** A demo vault's token, only for the demo pairing (Passwords.unlock checks the pairing first). */
    fun forDemo(slug: String): String? = synchronized(this) { keys[slug]?.first }

    /** Favorite on or off (POST /api/vault/passwords/favorite in the demo). */
    fun favorite(vault: String?, id: String?, on: Boolean) = synchronized(this) { if (vault != null && id != null) favorites["$vault/$id"] = on }

    private class Item(
        val id: String, val kind: String, val title: String, val urls: List<String> = emptyList(), val fields: Map<String, String> = emptyMap(),
        val favorite: Boolean = false, val folder: String? = null, val last4: String? = null, val exp: String? = null,
        val rules: Map<String, String>? = null, val hosts: List<String>? = null, val user: String? = null, val archived: Boolean = false, val usedAgo: Long? = null,
    )

    private fun host(u: String) = u.substringAfter("://").substringBefore('/').substringBefore(':').lowercase().removePrefix("www.")

    private fun vault(slug: String, name: String, level: String, items: List<Item>, now: Long, from: Map<String, Any?>? = null): Map<String, Any?> {
        val (_, pub) = key(slug)
        return buildMap {
            put("slug", slug); put("name", name); put("level", level); put("publicKey", pub)
            put("keep", mapOf("v" to Crypto.SEALED_V, "epk" to "", "box" to "", "kid" to KID))
            if (from != null) put("from", from)
            put("items", items.map { i ->
                buildMap {
                    put("id", i.id); put("kind", i.kind); put("title", i.title); put("urls", i.urls)
                    put("hosts", i.hosts ?: i.urls.filter { !it.startsWith("androidapp://") }.map(::host))
                    put("urlRules", i.rules); put("favorite", i.favorite); put("lastUsedAt", i.usedAgo?.let { now - it })
                    put("folder", i.folder); put("last4", i.last4); put("exp", i.exp)
                    put("updatedAt", now - 86_400_000L); put("archived", i.archived); put("versions", 0)
                    if (i.user != null) put("user", i.user)
                    put("fields", i.fields.mapValues { (f, plain) -> PwKeys.sealField(pub, PERSON, slug, i.id, f, plain).toMap() })
                }
            })
        }
    }

    private fun passkey(rp: String, user: String): String =
        WebAuthn.passkeyJson.encodeToString(PwPasskey.serializer(), WebAuthn.make(rp, user, ByteArray(16).also(random::nextBytes)).first)

    private fun card(name: String, number: String, m: String, y: String, cvc: String, zip: String) =
        PwEdit.cardJson(PwCard(name = name, number = number, expMonth = m, expYear = y, cvc = cvc, zip = zip))

    /**
     * The AutoFill sample (docs/passwords.md; the same people and logins as the iPhone's demo): three Google logins on
     * accounts.google.com, in three vaults (Personal with 2FA and a star, Work at Northwind with 2FA and a passkey, an
     * imported one titled "accounts.google.com"), then Amazon, GitHub with 2FA and Netflix. The usernames come along
     * (`user`) as the phone keeps them after its first unlock (Passwords.rememberUsers), so the rows show the accounts.
     */
    private fun build(now: Long): List<Map<String, Any?>> {
        val me = "sam.lee@gmail.com" // private-scan: allow example data of the demo
        val work = "sam@northwind.dev" // private-scan: allow example data of the demo
        val h = 3_600_000L
        val d = 24 * h
        val personal = listOf(
            Item("gp1", "login", "Google", listOf("https://accounts.google.com", "androidapp://com.google.android.gm"), mapOf("username" to me, "password" to "Sunny-Harbor-42-Kite", "otp" to "otpauth://totp/Google:sam.lee%40gmail.com?secret=JBSWY3DPEHPK3PXP&issuer=Google"), // private-scan: allow example data of the demo
                user = me, favorite = true, usedAgo = 2 * h),
            Item("am1", "login", "Amazon", listOf("https://www.amazon.com"), mapOf("username" to me, "password" to "Tq8&mZr3!wX"), user = me, folder = "Shopping", usedAgo = 5 * d),
            Item("gh1", "login", "GitHub", listOf("https://github.com"), mapOf("username" to "sam-lee", "password" to "x7#Kd9!pQ2vL4m", "otp" to "otpauth://totp/GitHub:sam-lee?secret=KRSXG5CTMVRXEZLU&issuer=GitHub", "notes" to "Recovery codes are in Private notes."),
                user = "sam-lee", usedAgo = 26 * h),
            Item("bk1", "login", "Bank of Example", listOf("https://online.bankofexample.com"), mapOf("username" to "sam.lee", "password" to "R9!vc_42#Lm0p", "otp" to "otpauth://totp/Bank%20of%20Example:sam.lee?secret=GEZDGNBVGY3TQOJQ&issuer=Bank%20of%20Example&period=30"),
                rules = mapOf("https://online.bankofexample.com" to "exact"), folder = "Finance"),
            Item("fg1", "passkey", "Figma", listOf("https://www.figma.com"), mapOf("passkey" to passkey("figma.com", me)), hosts = listOf("figma.com")),
            Item("cv1", "card", "Visa", fields = mapOf("card" to card("Sam Lee", "4242424242424242", "08", "2029", "123", "10115")), last4 = "4242", exp = "08/2029", folder = "Finance"),
            Item("wf1", "note", "Home Wi-Fi", fields = mapOf("notes" to "Network: Example-Home\nPassword: correct-horse-battery-staple"), folder = "Home"),
            Item("old1", "login", "Old forum", listOf("https://forum.example.org"), mapOf("username" to "sam", "password" to "hunter2"), archived = true),
        )
        val northwind = listOf(
            Item("gw1", "login", "Google · Work", listOf("https://accounts.google.com"), mapOf("username" to work, "password" to "Blue-Lantern-42-orbit", "otp" to "otpauth://totp/Google:sam%40northwind.dev?secret=MFRGGZDFMZTWQ2LK&issuer=Google"),
                user = work, usedAgo = d),
            Item("gwp1", "passkey", "Google · Work", listOf("https://accounts.google.com"), mapOf("passkey" to passkey("google.com", work)), hosts = listOf("google.com"), user = work),
            Item("ln1", "login", "Linear", listOf("https://linear.app"), mapOf("username" to work, "password" to "issue-Tracker#5"), user = work),
        )
        val family = listOf(
            // Imported from Chrome: the title is the address (the pick screen shows "Google", PwMatch.displayTitle).
            Item("gf1", "login", "accounts.google.com", listOf("https://accounts.google.com/"), mapOf("username" to "lee.family@gmail.com", "password" to "Pancake-Sunday-7"), // private-scan: allow example data of the demo
                user = "lee.family@gmail.com", usedAgo = 21 * d), // private-scan: allow example data of the demo
            Item("nf1", "login", "Netflix", listOf("https://www.netflix.com"), mapOf("username" to me, "password" to "popcorn-Night-2026"), user = me, folder = "Home"),
        )
        val shared = listOf(
            Item("aw1", "login", "AWS Console", listOf("https://console.aws.amazon.com"), mapOf("username" to "admin@example.com", "password" to "S3cure!Cloud#77"), user = "admin@example.com", usedAgo = h),
            Item("sp1", "login", "Stripe", listOf("https://dashboard.stripe.com"), mapOf("username" to "billing@example.com", "password" to "Pay-me-9!Zx"), user = "billing@example.com", favorite = true),
            Item("vc1", "login", "Vercel", listOf("https://vercel.com"), mapOf("username" to work, "password" to "deploy!Now42"), user = work),
            Item("st1", "note", "Staging server", fields = mapOf("notes" to "Host: staging.example.com\nUser: deploy")),
        )
        val private = listOf(
            Item("pp1", "note", "Passport", fields = mapOf("notes" to "Number: X1234567\nValid until 2031-05-01")),
            Item("rc1", "note", "GitHub recovery codes", fields = mapOf("notes" to "a1b2-c3d4\ne5f6-g7h8\ni9j0-k1l2")),
            Item("ap1", "login", "Apple Account", listOf("https://account.apple.com"), mapOf("username" to me, "password" to "Orchard!Tree#31")),
        )
        return listOf(
            vault("personal", "Personal", "approval", personal, now),
            vault("northwind", "Northwind", "approval", northwind, now),
            vault("family", "Family", "free", family, now),
            vault("shared", "Shared with agents", "free", shared, now, mapOf("vault" to "op-work", "sync" to true, "at" to now - 2 * h)),
            vault("private", "Private notes", "never", private, now),
        )
    }

    /** GET /api/vault/passwords's vaults in the demo, with the favorites as set in this demo. */
    @Suppress("UNCHECKED_CAST")
    fun vaults(now: Long = System.currentTimeMillis()): List<Map<String, Any?>> = synchronized(this) {
        val all = made ?: build(now).also { made = it }
        all.map { v ->
            val slug = v["slug"] as String
            v + ("items" to (v["items"] as List<Map<String, Any?>>).map { i -> favorites["$slug/${i["id"]}"]?.let { f -> i + ("favorite" to f) } ?: i })
        }
    }
}
