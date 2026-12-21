package dev.taskdesk.mobile

import android.text.InputType
import dev.taskdesk.mobile.autofill.Fields
import dev.taskdesk.mobile.autofill.FillMemory
import dev.taskdesk.mobile.vault.PwItem
import dev.taskdesk.mobile.vault.PwRef
import dev.taskdesk.mobile.vault.PwVault
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** One fingerprint per sign-in, the login picked on a site, code pages and the picker row's words (FillMemory). */
class FillMemoryTest {
    @After fun clear() = FillMemory.clear()

    @Test
    fun siteIsTheRegistrableDomainOrThePackage() {
        assertEquals("google.com", FillMemory.siteOf("accounts.google.com", "com.android.chrome"))
        assertEquals("google.com", FillMemory.siteOf("myaccount.google.com", null))
        assertEquals("com.example.app", FillMemory.siteOf(null, "com.Example.App"))
        assertNull(FillMemory.siteOf(" ", null))
    }

    @Test
    fun oneFingerprintPerSignIn() {
        val t0 = 1_000_000L
        FillMemory.record("google.com", "personal", "g1", t0, unlocked = true)
        val last = FillMemory.last
        // The password page 20 s later: the same login on the same site.
        assertTrue(FillMemory.canSkip(last, "google.com", "personal", "g1", t0 + 20_000))
        // Another login, another site, or after the window: a new prompt.
        assertFalse(FillMemory.canSkip(last, "google.com", "personal", "g2", t0 + 20_000))
        assertFalse(FillMemory.canSkip(last, "google.com", "work", "g1", t0 + 20_000))
        assertFalse(FillMemory.canSkip(last, "amazon.com", "personal", "g1", t0 + 20_000))
        assertFalse(FillMemory.canSkip(last, "google.com", "personal", "g1", t0 + FillMemory.HOLD_MS + 1))
        assertFalse(FillMemory.canSkip(null, "google.com", "personal", "g1", t0))
        assertFalse(FillMemory.canSkip(last, null, "personal", "g1", t0))
        // A fill without a prompt keeps the window's start: no chain past 90 s from the fingerprint.
        FillMemory.record("google.com", "personal", "g1", t0 + 60_000, unlocked = false)
        assertEquals(t0, FillMemory.last!!.unlockedAt)
        assertEquals(t0 + 60_000, FillMemory.last!!.filledAt)
        assertFalse(FillMemory.canSkip(FillMemory.last, "google.com", "personal", "g1", t0 + 100_000))
        // A fill of another login without a prompt cannot happen; it leaves the memory as it was.
        FillMemory.record("google.com", "personal", "g2", t0 + 61_000, unlocked = false)
        assertEquals("g1", FillMemory.last!!.item)
    }

    @Test
    fun theLoginPickedComesFirstForTwoMinutes() {
        val t0 = 5_000_000L
        FillMemory.record("google.com", "work", "gw", t0, unlocked = true)
        assertEquals("gw", FillMemory.recent(FillMemory.last, "google.com", t0 + 60_000)?.item)
        assertNull(FillMemory.recent(FillMemory.last, "google.com", t0 + FillMemory.REMEMBER_MS + 1))
        assertNull(FillMemory.recent(FillMemory.last, "github.com", t0 + 1_000))
        val v = PwVault("personal", "Personal")
        val w = PwVault("work", "Work")
        val a = PwRef(v, PwItem("ga", title = "Google"), 3)
        val b = PwRef(w, PwItem("gw", title = "Google · Work"), 3)
        val c = PwRef(v, PwItem("gh", title = "GitHub"), 0)
        assertEquals(listOf("gw", "ga", "gh"), FillMemory.first(listOf(a, b, c), "work", "gw").map { it.item.id })
        assertEquals(listOf("ga", "gw", "gh"), FillMemory.first(listOf(a, b, c), null, null).map { it.item.id })
        // A login picked with Allow Once (not among the matches) is put first too.
        assertEquals(listOf("gh", "ga"), FillMemory.first(listOf(a), "personal", "gh", c).map { it.item.id })
    }

    @Test
    fun codePages() {
        assertTrue(FillMemory.codeOnly(user = false, password = false, otp = true))
        assertFalse(FillMemory.codeOnly(user = true, password = false, otp = true))
        assertFalse(FillMemory.codeOnly(user = false, password = true, otp = true))
        assertFalse(FillMemory.codeOnly(user = false, password = false, otp = false))
        val text = InputType.TYPE_CLASS_TEXT
        // Google's 2-Step Verification field (name="totpPin") and plain "PIN" fields are code fields; words with "pin"
        // inside them are not.
        assertEquals(Fields.Kind.OTP, Fields.kindOf(emptyList(), mapOf("type" to "tel", "name" to "totpPin", "id" to "totpPin"), text, ""))
        assertEquals(Fields.Kind.OTP, Fields.kindOf(emptyList(), emptyMap(), text, "Enter PIN"))
        assertEquals(Fields.Kind.OTP, Fields.kindOf(emptyList(), emptyMap(), text, "pin_code"))
        assertEquals(Fields.Kind.NONE, Fields.kindOf(emptyList(), emptyMap(), text, "shipping_note"))
        assertEquals(Fields.Kind.NONE, Fields.kindOf(emptyList(), emptyMap(), text, "spinner"))
    }

    @Test
    fun rowWords() {
        val g = PwItem("g", title = "accounts.google.com", urls = listOf("https://accounts.google.com/"), has = listOf("otp", "password", "username"))
        assertEquals("google.com · Family", FillMemory.caption(g, "Family"))
        assertEquals("Family", FillMemory.caption(PwItem("a", urls = listOf("androidapp://com.example.app")), "Family"))
        assertEquals(listOf("2FA", "Passkey"), FillMemory.badges(g, passkey = true))
        assertEquals(emptyList<String>(), FillMemory.badges(PwItem("n"), passkey = false))
        assertEquals("sam.lee@gmail.com", FillMemory.middle("sam.lee@gmail.com", 30)) // private-scan: allow example data of the demo
        val cut = FillMemory.middle("samuel.lee.longname@northwind-industries.dev", 20) // private-scan: allow example address of the test
        assertEquals(20, cut.length)
        assertTrue(cut.startsWith("samuel.lee") && cut.endsWith("ries.dev") && "…" in cut)
    }
}
