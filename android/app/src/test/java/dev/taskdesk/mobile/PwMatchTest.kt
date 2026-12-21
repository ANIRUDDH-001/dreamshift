package dev.taskdesk.mobile

import dev.taskdesk.mobile.vault.PwItem
import dev.taskdesk.mobile.vault.PwMatch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import org.junit.Assert.assertEquals
import org.junit.Test

/** Verifies Android PwMatch matches shared/passwords/pwmatch.cases.json (1:1 with server and iOS). */
class PwMatchTest {
    private val cases = Json.parseToJsonElement(
        requireNotNull(javaClass.classLoader?.getResourceAsStream("pwmatch.cases.json")) { "missing pwmatch.cases.json" }
            .bufferedReader().readText(),
    ).jsonObject

    @Test
    fun registrableCases() {
        for (el in cases["registrable"]!!.jsonArray) {
            val c = el.jsonObject
            val host = c["host"]!!.jsonPrimitive.content
            val want = c["want"]?.jsonPrimitive?.contentOrNull
            assertEquals("registrable($host)", want, PwMatch.registrableOrNull(host))
        }
    }

    @Test
    fun urlMatchCases() {
        for (el in cases["urlMatch"]!!.jsonArray) {
            val c = el.jsonObject
            val name = c["name"]!!.jsonPrimitive.content
            val item = c["item"]!!.jsonPrimitive.content
            val page = c["page"]!!.jsonPrimitive.content
            val behavior = c["behavior"]?.jsonPrimitive?.contentOrNull ?: "anywhere"
            val allowLocal = c["allowLocal"]?.jsonPrimitive?.booleanOrNull ?: false
            val want = c["want"]!!.jsonPrimitive.content.toInt()
            assertEquals("$name: urlMatch($item, $page)", want, PwMatch.urlMatch(item, page, behavior, allowLocal))
        }
    }

    /** Every `displayTitle` case: the row's line 1 (`want`) and its line 3's site (`site`), as server/pwmatch.ts says. */
    @Test
    fun displayTitleCases() {
        val all = cases["displayTitle"]!!.jsonArray
        check(all.isNotEmpty())
        for (el in all) {
            val c = el.jsonObject
            val title = c["title"]!!.jsonPrimitive.content
            val urls = c["urls"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals("displayTitle($title, $urls)", c["want"]!!.jsonPrimitive.content, PwMatch.displayTitle(title, urls))
            c["site"]?.jsonPrimitive?.contentOrNull?.let { assertEquals("siteLabel($urls)", it, PwMatch.siteLabel(urls)) }
        }
    }

    @Test
    fun rankCases() {
        data class Entry(val item: PwItem, val score: Int, val lastUsedForSite: Long)
        for (el in cases["rank"]!!.jsonArray) {
            val c = el.jsonObject
            val name = c["name"]!!.jsonPrimitive.content
            val page = c["page"]!!.jsonPrimitive.content
            val appPkg = c["appPkg"]?.jsonPrimitive?.contentOrNull
            val want = c["want"]!!.jsonArray.map { it.jsonPrimitive.content }
            val entries = c["items"]!!.jsonArray.mapNotNull { itEl ->
                val o = itEl.jsonObject
                val rules = o["urlRules"]?.jsonObject?.mapValues { (_, v) -> v.jsonPrimitive.content }
                val item = PwItem(
                    id = o["id"]!!.jsonPrimitive.content,
                    title = o["title"]!!.jsonPrimitive.content,
                    user = o["username"]?.jsonPrimitive?.contentOrNull,
                    urls = o["urls"]!!.jsonArray.map { it.jsonPrimitive.content },
                    urlRules = rules,
                    favorite = o["favorite"]?.jsonPrimitive?.booleanOrNull ?: false,
                    lastUsedAt = o["lastUsedAt"]?.jsonPrimitive?.longOrNull?.toDouble(),
                    archived = o["archived"]?.jsonPrimitive?.booleanOrNull ?: false,
                )
                val score = PwMatch.itemScore(item, page, appPkg, allowLocal = false)
                if (score <= 0) null else Entry(item, score, o["lastUsedForSite"]?.jsonPrimitive?.longOrNull ?: 0L)
            }
            val cmp = PwMatch.rankComparator<Entry>(
                scoreOf = { it.score },
                favoriteOf = { it.item.favorite },
                lastUsedForSiteOf = { it.lastUsedForSite },
                lastUsedAtOf = { it.item.lastUsedAt?.toLong() ?: 0L },
                titleOf = { it.item.title },
                userOf = { it.item.user ?: "" },
            )
            val got = entries.sortedWith(cmp).map { it.item.id }
            assertEquals(name, want, got)
        }
    }
}
