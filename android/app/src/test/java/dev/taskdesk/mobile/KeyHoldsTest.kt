package dev.taskdesk.mobile

import dev.taskdesk.mobile.autofill.FillMemory
import dev.taskdesk.mobile.vault.KeyHolds
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The open vaults' keys (Passwords, KeyHolds). The Passwords page's holds and a sign-in's fill grant are apart:
 * - leaving the Passwords page ends its own holds but never a sign-in's 90 s grant (before, the page's ON_STOP, another
 *   app in front even for a moment, dropped every key, so the next page of a sign-in asked again);
 * - the grant is one login on one site for 90 s from its approval, never extended, and never an open vault: the
 *   Passwords page ([KeyHolds.get], [KeyHolds.slugs]), other items of that vault and other sites all ask again.
 */
class KeyHoldsTest {
    private val fill = FillMemory.HOLD_MS
    private val page = 5 * 60_000L

    @Test fun pageLeavingKeepsAFillGrant() {
        val h = KeyHolds<String>()
        h.grantFill("work", "mail", "google.com", "k", 1_000, fill)
        h.closePage()
        assertEquals("k", h.fillKey("work", "mail", "google.com", 65_000))
        assertEquals("k", h.fillKey("work", "mail", "google.com", 1_000 + fill))
        assertNull(h.fillKey("work", "mail", "google.com", 1_001 + fill))
    }

    @Test fun pageLeavingEndsThePageHold() {
        val h = KeyHolds<String>()
        h.put("personal", "p", 1_000 + page)
        assertEquals("p", h.get("personal", 60_000))
        assertEquals(setOf("personal"), h.slugs)
        h.closePage()
        assertNull(h.get("personal", 60_001))
        assertEquals(emptySet<String>(), h.slugs)
    }

    @Test fun aFillGrantNeverOpensTheVault() {
        // M5: after a fill, the Passwords page and the vault's other items must still ask for the fingerprint.
        val h = KeyHolds<String>()
        h.grantFill("work", "mail", "google.com", "k", 1_000, fill)
        assertNull(h.get("work", 2_000))
        assertEquals(emptySet<String>(), h.slugs)
        h.closePage()
        assertNull(h.get("work", 2_000))
    }

    @Test fun aFillGrantIsOneLoginOnOneSite() {
        val h = KeyHolds<String>()
        h.grantFill("work", "mail", "google.com", "k", 1_000, fill)
        assertNull(h.fillKey("work", "bank", "google.com", 2_000))   // another item of that vault
        assertNull(h.fillKey("other", "mail", "google.com", 2_000))  // another vault
        assertNull(h.fillKey("work", "mail", "example.com", 2_000))  // another site
        assertNull(h.fillKey("work", "mail", null, 2_000))           // no site
        assertEquals("k", h.fillKey("work", "mail", "google.com", 2_000))  // a miss does not end it
    }

    @Test fun noSiteNoGrant() {
        val h = KeyHolds<String>()
        h.grantFill("work", "mail", null, "k", 1_000, fill)
        assertNull(h.fillKey("work", "mail", null, 1_001))
        h.grantFill("work", "mail", "", "k", 1_000, fill)
        assertNull(h.fillKey("work", "mail", "", 1_001))
    }

    @Test fun aFillGrantIsNeverExtended() {
        // Fills inside the window use the grant but do not move its end: 90 s from the approval.
        val h = KeyHolds<String>()
        h.grantFill("work", "mail", "google.com", "k", 0, fill)
        for (t in listOf(10_000L, 40_000L, 80_000L)) assertEquals("k", h.fillKey("work", "mail", "google.com", t))
        assertNull(h.fillKey("work", "mail", "google.com", fill + 1))
        // A clock before the approval (it cannot run back, but never stretch on it).
        val g = KeyHolds<String>()
        g.grantFill("work", "mail", "google.com", "k", 5_000, fill)
        assertNull(g.fillKey("work", "mail", "google.com", 4_999))
    }

    @Test fun aNewApprovalReplacesTheGrant() {
        val h = KeyHolds<String>()
        h.grantFill("work", "mail", "google.com", "k", 0, fill)
        h.grantFill("personal", "shop", "example.com", "p", 1_000, fill)
        assertNull(h.fillKey("work", "mail", "google.com", 2_000))
        assertEquals("p", h.fillKey("personal", "shop", "example.com", 2_000))
    }

    @Test fun bothOnOneVaultStayApart() {
        // The page opened the vault, then a fill approved one of its logins: leaving the page closes the vault, the
        // grant still fills only that login.
        val h = KeyHolds<String>()
        h.put("work", "k", page)
        h.grantFill("work", "mail", "google.com", "k", 10_000, fill)
        assertEquals("k", h.get("work", 20_000))
        h.closePage()
        assertNull(h.get("work", 20_000))
        assertNull(h.fillKey("work", "bank", "google.com", 20_000))
        assertEquals("k", h.fillKey("work", "mail", "google.com", 20_000))
        // A page hold keeps the longer end.
        val g = KeyHolds<String>()
        g.put("work", "k", page)
        g.put("work", "k", 1_000)
        assertEquals("k", g.get("work", page))
    }

    @Test fun lockEndsEverything() {
        val h = KeyHolds<String>()
        h.grantFill("work", "mail", "google.com", "k", 0, fill)
        h.put("personal", "p", page)
        h.clear()
        assertNull(h.fillKey("work", "mail", "google.com", 1))
        assertNull(h.get("personal", 1))
        assertTrue(h.slugs.isEmpty())
    }

    @Test fun theGrantsSite() {
        // A page's registrable domain, an app's package; nothing for a browser without a page address or for neither.
        assertEquals("google.com", FillMemory.grantSite("accounts.google.com", "com.android.chrome", browser = true))
        assertEquals("com.example.app", FillMemory.grantSite(null, "com.example.app", browser = false))
        assertNull(FillMemory.grantSite(null, "com.android.chrome", browser = true))
        assertNull(FillMemory.grantSite("", "com.android.chrome", browser = true))
        assertNull(FillMemory.grantSite(null, null, browser = false))
    }
}
