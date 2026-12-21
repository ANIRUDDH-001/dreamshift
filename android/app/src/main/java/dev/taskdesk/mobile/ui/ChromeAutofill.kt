package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.SettingsTree
import dev.taskdesk.mobile.api.json
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.VaultModel
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// AutoFill in Chrome on the person's computer (docs/passwords.md "AutoFill in Chrome"; web `ChromeAutofill` and
// `NoAutoSignIn` in web/PasswordVaults.tsx, the iPhone's ChromeAutofill.swift): the Dreamshift extension offers the
// logins on sign-in pages, the desktop app opens one after the person's yes, and with this switch on a pick also signs
// in. The phone only sets the person's switches (stored on the server, GET/POST /api/settings/personal); its own
// AutoFill in other apps is Fill in other apps.

/** The two values this page needs from GET/POST /api/settings/personal (a server before them: null, nothing shows). */
private data class AutoSignIn(val on: Boolean, val off: Set<String>)

private fun autoSignInOf(o: JsonObject): AutoSignIn? {
    val on = o["autoSignIn"]?.jsonPrimitive?.booleanOrNull ?: return null
    val off = runCatching { o["noAutoSignIn"]?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull }?.toSet() }.getOrNull() ?: emptySet()
    return AutoSignIn(on, off)
}

/** Settings › Passwords and keys › AutoFill: the one switch. */
internal fun LazyListScope.chromeAutofillBlock(vm: VaultModel) {
    // One item for head, switch and foot: a server before the switch answers without it, and then the whole block
    // goes (not an empty panel under the head).
    item {
        val p = LocalPalette.current
        val scope = rememberCoroutineScope()
        var state by remember { mutableStateOf<AutoSignIn?>(null) }
        var error by remember { mutableStateOf<String?>(null) }
        var loaded by remember { mutableStateOf(false) }
        LaunchedEffect(Unit) {
            runCatching { autoSignInOf(json.parseToJsonElement(vm.raw("/api/settings/personal")).jsonObject) }
                .onSuccess { state = it }.onFailure { error = it.message }
            loaded = true
        }
        if (loaded && state == null && error == null) return@item
        Column {
            Head(tr(SettingsTree.Passwords.AUTOFILL))
            Panel {
                val s = state
                if (s == null && !loaded) SkeletonRows(1, meta = false, trailing = SkeletonTrailing.SWITCH)
                else if (s != null) Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(tr(SettingsTree.Passwords.AUTO_SIGN_IN), color = p.ink, modifier = Modifier.weight(1f))
                    Switch(s.on, { on ->
                        val before = s
                        state = s.copy(on = on)
                        error = null
                        scope.launch {
                            runCatching { autoSignInOf(json.parseToJsonElement(vm.raw("/api/settings/personal", "POST", mapOf("autoSignIn" to on))).jsonObject) }
                                .onSuccess { r -> if (r != null) state = r }
                                .onFailure { e -> state = before; error = e.message }
                        }
                    }, colors = tdSwitchColors())
                }
                error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.danger) }
            }
            Foot(tr("Applies to Chrome on your computer: Dreamshift there offers your logins on sign-in pages. On: a pick also signs you in, step by step (email, password, code). Off: it only fills. One unlock covers one sign-in: the same login on the same site fills again without asking for 90 seconds."))
        }
    }
}

/** A login's own "Don't sign in automatically" (the item view): AutoFill in Chrome only fills this login. `raw` is the
 *  Settings pages' plain call (VaultModel.raw); `frame` draws the box around it, only while there is a row (a server
 *  before the switch: nothing, not an empty box). */
@Composable
internal fun NoAutoSignInRow(raw: suspend (String, String, Map<String, Any?>?) -> String, itemId: String, frame: @Composable (@Composable () -> Unit) -> Unit) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var state by remember { mutableStateOf<AutoSignIn?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var loaded by remember { mutableStateOf(false) }
    LaunchedEffect(itemId) {
        runCatching { autoSignInOf(json.parseToJsonElement(raw("/api/settings/personal", "GET", null)).jsonObject) }
            .onSuccess { state = it }.onFailure { error = it.message }
        loaded = true
    }
    val s = state
    if (s == null && !loaded) { frame { SkeletonRows(1, meta = false, trailing = SkeletonTrailing.SWITCH) }; return }
    if (s == null) return
    frame { Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(tr("Don't sign in automatically"), color = p.ink, modifier = Modifier.weight(1f))
            Switch(itemId in s.off, { off ->
                val before = s
                state = s.copy(off = if (off) s.off + itemId else s.off - itemId)
                error = null
                scope.launch {
                    runCatching { autoSignInOf(json.parseToJsonElement(raw("/api/settings/personal", "POST", mapOf("noAutoSignIn" to mapOf("id" to itemId, "off" to off)))).jsonObject) }
                        .onSuccess { r -> if (r != null) state = r }
                        .onFailure { e -> state = before; error = e.message }
                }
            }, colors = tdSwitchColors())
        }
        Text(
            error ?: tr(if (!s.on) "Off for every login in Settings › Passwords and keys › AutoFill" else "AutoFill in Chrome on your computer fills this login and leaves the sign-in click to you"),
            style = MaterialTheme.typography.bodySmall,
            color = if (error != null) p.danger else p.inkFaint,
        )
    } }
}
