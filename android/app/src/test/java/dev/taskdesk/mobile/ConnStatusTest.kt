package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.content
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/connstatus.cases.json, the cases the web (connstatus.test.ts) and the iPhone run too. */
class ConnStatusTest {
    private fun opt(o: JsonObject, k: String) = o[k]?.takeIf { it !is JsonNull }?.jsonPrimitive

    @Test
    fun cases() {
        val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("connstatus.cases.json")!!.readText()).jsonObject
        assertEquals(ConnStatus.RECONNECTING_AFTER_MS, file["reconnectingAfterMs"]!!.jsonPrimitive.long)
        assertEquals(ConnStatus.BACK_MS, file["backMs"]!!.jsonPrimitive.long)
        val cases = file["cases"]!!.jsonArray.map { it.jsonObject }
        assertTrue(cases.size > 10)
        for (c in cases) {
            val name = c["name"]!!.jsonPrimitive.content
            val i = c["in"]!!.jsonObject
            val w = c["want"]!!.jsonObject
            val s = ConnStatus.of(
                ConnStatus.Input(
                    path = opt(i, "path")?.booleanOrNull,
                    offline = i["offline"]!!.jsonPrimitive.boolean,
                    connectingSince = opt(i, "connectingSince")?.longOrNull,
                    calm = opt(i, "calm")?.contentOrNull,
                    server = i["server"]!!.jsonPrimitive.boolean,
                    nextTryAt = opt(i, "nextTryAt")?.longOrNull,
                    recoveredAt = opt(i, "recoveredAt")?.longOrNull,
                    now = i["now"]!!.jsonPrimitive.long,
                ),
            )
            assertEquals(name, w["kind"]!!.jsonPrimitive.content, s.kind.key)
            assertEquals(name, w["text"]!!.jsonPrimitive.content, s.text)
            assertEquals(name, w["short"]!!.jsonPrimitive.content, s.short)
            assertEquals(name, w["tone"]!!.jsonPrimitive.content, s.tone.key)
            assertEquals(name, w["spinner"]!!.jsonPrimitive.boolean, s.spinner)
            assertEquals(name, w["retry"]!!.jsonPrimitive.boolean, s.retry)
            assertEquals(name, opt(w, "seconds")?.intOrNull, s.seconds)
        }
        for (d in file["retryDelay"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(d["ms"]!!.jsonPrimitive.long, ConnStatus.retryDelay(d["failures"]!!.jsonPrimitive.int))
        }
    }
}
