package dev.taskdesk.mobile.vault

/**
 * The keys of open vaults and how long each stays in memory (Passwords). Two stores, kept apart:
 *
 * - The Passwords page's holds, one per vault: what the page opened with its own approval, closed when the page goes
 *   ([closePage]). Only these are "open" ([slugs], [get]): the page, the item screens and edits read them.
 * - A sign-in's fill grant: one login (`vault` + `item`) on one site, for [FILL] mode only (FillActivity), so the next
 *   page of the same sign-in fills without a new prompt. It lasts a fixed time from its approval and is never extended;
 *   a new grant replaces it. It never shows through [slugs] or [get], so the Passwords page and every other item still
 *   ask for the fingerprint while it lasts. Leaving the Passwords page does not end it (the page stops whenever another
 *   app comes to the front, also for a moment).
 *
 * [clear] (Lock, unpair, another server) ends both. Times are a monotonic clock (SystemClock.elapsedRealtime), never the
 * wall clock, so a clock change cannot stretch or cut a hold. Plain rules, tested in KeyHoldsTest.
 */
class KeyHolds<K> {
    private class Held<K>(val key: K, val until: Long)
    private class Grant<K>(val vault: String, val item: String, val site: String, val key: K, val at: Long, val ms: Long)

    private val page = mutableMapOf<String, Held<K>>()
    private var grant: Grant<K>? = null

    /** The vaults the Passwords page holds now (may still list one that ran out; [get] drops it). Never a fill grant's. */
    val slugs: Set<String> @Synchronized get() = page.keys.toSet()

    /** The page holds `key` until `until`; a longer hold already there stays. */
    @Synchronized fun put(slug: String, key: K, until: Long) {
        page[slug] = Held(key, maxOf(until, page[slug]?.until ?: 0L))
    }

    /** The page's key while its hold lasts at `now`; an expired one goes. A fill grant never answers here. */
    @Synchronized fun get(slug: String, now: Long): K? {
        val h = page[slug] ?: return null
        if (now > h.until) { page.remove(slug); return null }
        return h.key
    }

    /**
     * A sign-in's approval of one login on one site at `now`: good for `ms` from then, never longer. Replaces any grant
     * before (one sign-in at a time). No site, no grant: a request without a site must ask every time.
     */
    @Synchronized fun grantFill(vault: String, item: String, site: String?, key: K, now: Long, ms: Long) {
        if (site.isNullOrEmpty() || ms <= 0) { grant = null; return }
        grant = Grant(vault, item, site, key, now, ms)
    }

    /** The grant's key only for the same login on the same site inside its window; anything else gets null. */
    @Synchronized fun fillKey(vault: String, item: String, site: String?, now: Long): K? {
        val g = grant ?: return null
        if (now - g.at !in 0..g.ms) { grant = null; return null }
        if (site.isNullOrEmpty() || g.site != site || g.vault != vault || g.item != item) return null
        return g.key
    }

    /** The Passwords page went: its holds end; a sign-in's fill grant keeps its own end. */
    @Synchronized fun closePage() = page.clear()

    /** Lock: every key goes, the fill grant too. */
    @Synchronized fun clear() { page.clear(); grant = null }
}
