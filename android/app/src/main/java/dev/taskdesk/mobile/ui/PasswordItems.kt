package dev.taskdesk.mobile.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.view.HapticFeedbackConstants
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.SearchMatch
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.Passwords
import dev.taskdesk.mobile.vault.PwItem
import dev.taskdesk.mobile.vault.PwKeys
import dev.taskdesk.mobile.vault.PwPasskey
import dev.taskdesk.mobile.vault.PwVault
import dev.taskdesk.mobile.vault.Totp
import dev.taskdesk.mobile.vault.VaultModel
import dev.taskdesk.mobile.vault.WebAuthn
import kotlinx.coroutines.delay

// Settings › Passwords and keys, the iPhone's PasswordDetailView.swift on Android (Option 3: vaults and categories
// split): the item avatar, the one-time code ring, the colored password, an item's read view and All Items / Favorites.

/** Favorites first, then the title and the username (A to Z): the lists' order on every app. */
internal val pwOrder: Comparator<PwItem> = compareByDescending<PwItem> { it.favorite }
    .thenBy { it.title.lowercase() }
    .thenBy { it.user.orEmpty().lowercase() }

/** Rounded-square item icon: the category's glyph (card, passkey, note) or a login's first letter, in its tint. */
@Composable
fun PwItemAvatar(item: PwItem, size: Dp = 34.dp) {
    val tint = pwKindColor(item.kind)
    Box(Modifier.size(size).background(tint.copy(alpha = 0.14f), RoundedCornerShape(size * 0.26f)), contentAlignment = Alignment.Center) {
        val icon = when (item.kind) { "card" -> LineIcons.Card; "passkey" -> LineIcons.Passkey; "note" -> LineIcons.Note; else -> null }
        if (icon != null) Icon(icon, null, Modifier.size(size * 0.5f), tint = tint)
        else Text(item.title.take(1).uppercase(), color = tint, fontWeight = FontWeight.SemiBold, fontSize = (size.value * 0.46f).sp)
    }
}

/** The 30-second countdown ring of a one-time code; red at 5 seconds and less. */
@Composable
fun PwOtpRing(left: Int, period: Int = 30, size: Dp = 24.dp) {
    val p = LocalPalette.current
    val color = if (left <= 5) p.danger else p.ink
    val track = p.inkFaint.copy(alpha = 0.25f)
    val progress = (left.toFloat() / period.coerceAtLeast(1)).coerceIn(0f, 1f)
    Box(Modifier.size(size), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            val w = 2.6.dp.toPx()
            val box = Size(this.size.width - w, this.size.height - w)
            drawArc(track, 0f, 360f, false, topLeft = Offset(w / 2, w / 2), size = box, style = Stroke(w))
            drawArc(color, -90f, 360f * progress, false, topLeft = Offset(w / 2, w / 2), size = box, style = Stroke(w, cap = StrokeCap.Round))
        }
        val fs = (size.value * 0.36f).sp
        Text("$left", color = color, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelSmall.copy(fontSize = fs, lineHeight = fs))
    }
}

/** A revealed password: digits blue, symbols red, letters in the ink (so look-alikes are told apart). */
@Composable
fun coloredPassword(text: String): AnnotatedString {
    val p = LocalPalette.current
    return buildAnnotatedString {
        text.forEach { ch ->
            val c = when { ch.isDigit() -> p.stReview; !ch.isLetter() && !ch.isWhitespace() -> p.danger; else -> p.ink }
            withStyle(SpanStyle(color = c)) { append(ch) }
        }
    }
}

/** A list row of an item: its avatar, the title (a star when it is a favorite), the username, what it is and, in All
 *  Items, its vault; a login with a one-time code shows the live code once its vault is open. */
@Composable
internal fun PwItemRow(i: PwItem, vaultName: String?, query: String, unlocked: Boolean, slug: String, onClick: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        PwItemAvatar(i, 34.dp)
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(highlighted(i.title, query, searchHitColor()), fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (i.favorite) Icon(LineIcons.StarFilled, tr("Favorite"), Modifier.size(IconSize.inline), tint = pwStarColor())
            }
            i.user?.takeIf { it.isNotEmpty() && i.kind != "note" }?.let { Text(highlighted(it, query, searchHitColor()), style = MaterialTheme.typography.bodyMedium, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            Text(highlighted(subtitle(i) + (vaultName?.let { " · $it" } ?: ""), query, searchHitColor()), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if ("otp" in i.has) RowCode(slug, i, unlocked)
    }
}

/** A block of rows on the surface, with a line between them. */
@Composable
private fun Group(content: @Composable ColumnScope.() -> Unit) {
    val p = LocalPalette.current
    val shape = RoundedCornerShape(12.dp)
    Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp).fillMaxWidth().clip(shape).background(p.surface).border(1.dp, p.line, shape), content = content)
}

@Composable
private fun Line() = HorizontalDivider(Modifier.padding(start = 16.dp), color = LocalPalette.current.line)

/** One field: its label above its value; a tap copies it (or opens the vault); `trailing` on the right. */
@Composable
private fun FieldRow(label: String?, onClick: (() -> Unit)? = null, trailing: (@Composable () -> Unit)? = null, value: @Composable () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(start = 16.dp, end = 8.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(end = 8.dp)) {
            if (label != null) Text(label, style = MaterialTheme.typography.labelMedium, color = p.inkFaint)
            value()
        }
        trailing?.invoke()
    }
}

@Composable
private fun PwValue(text: String, mono: Boolean = false, color: Color = LocalPalette.current.ink) =
    Text(text, color = color, fontFamily = if (mono) FontFamily.Monospace else null)

/**
 * An item's read view (the iPhone's PwItemDetailView): a tap on any field copies it (a short buzz and a note at the
 * bottom; passwords, codes and card numbers marked sensitive and cleared after a minute), Reveal shows the password
 * with its digits and symbols colored, the one-time code runs live with its ring (the otpauth seed stays hidden), every
 * website with its fill rule, the favorite star, and Edit, Move to… and Delete.
 */
@Composable
fun PasswordItemScreen(vm: VaultModel, slug: String, id: String, onBack: () -> Unit) {
    val ctx = LocalContext.current
    val view = LocalView.current
    val uri = LocalUriHandler.current
    val p = LocalPalette.current
    val list by Passwords.list.collectAsState()
    val all by Passwords.items.collectAsState()
    val open by Passwords.open.collectAsState()
    val busy by vm.busy.collectAsState()
    val note by vm.note.collectAsState()
    var revealed by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf(false) }
    var toast by remember { mutableStateOf<String?>(null) }
    var toastN by remember { mutableIntStateOf(0) }
    LaunchedEffect(toastN) { if (toast != null) { delay(1500); toast = null } }
    val v = list?.vaults?.firstOrNull { x -> x.slug == slug }
    val cur = all[slug]?.items?.firstOrNull { x -> x.id == id }
    if (list == null) { Page("", onBack) { item { SkeletonRows(4) } }; return }
    if (v == null || cur == null) { Page(tr("Passwords"), onBack) { item { Foot(tr("This item is gone.")) } }; return }
    val canRead = slug in open && Passwords.key(slug) != null
    val s = remember(cur, canRead) { if (canRead) runCatching { Passwords.secrets(slug, cur) }.getOrNull() else null }
    val passkeyUser = remember(cur, canRead) {
        if (!canRead) null else cur.fields["passkey"]?.let { sealed ->
            runCatching { WebAuthn.passkeyJson.decodeFromString(PwPasskey.serializer(), PwKeys.openField(Passwords.key(slug)!!, v.publicKey, cur.id, "passkey", sealed)).userName }.getOrNull()
        }
    }
    val unlock = { if (v.keep != null) vm.openPasswords(v) }
    fun copy(value: String, label: String, sensitive: Boolean) {
        if (sensitive) copySecret(ctx, label, value)
        else ctx.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(label, value))
        view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
        toast = label; toastN++
    }
    Box(Modifier.fillMaxSize()) {
        Page("", onBack, actions = { TextButton(onClick = { editing = true }, enabled = busy == null) { Text(tr("Edit")) } }) {
            item { NoteRow(note) }
            item {
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    PwItemAvatar(cur, 46.dp)
                    Column(Modifier.weight(1f)) {
                        Text(cur.title.ifEmpty { tr("Login") }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        Text(v.name, style = MaterialTheme.typography.bodyMedium, color = p.inkMuted, maxLines = 1)
                    }
                    IconButton(onClick = { vm.setPasswordFavorite(v, cur, !cur.favorite) }) {
                        Icon(if (cur.favorite) LineIcons.StarFilled else LineIcons.Star, if (cur.favorite) tr("Remove from favorites") else tr("Add to favorites"), Modifier.size(IconSize.bar), tint = if (cur.favorite) pwStarColor() else p.inkFaint)
                    }
                }
            }
            if (!canRead && cur.fields.isNotEmpty()) item {
                if (v.keep == null) Foot(Passwords.notHere(v.name))
                else Group {
                    Row(Modifier.fillMaxWidth().clickable(enabled = busy == null, onClick = unlock).padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(LineIcons.Fingerprint, null, Modifier.size(IconSize.row), tint = p.ink)
                        Text(tr("Open with fingerprint or face"), fontWeight = FontWeight.Medium, modifier = Modifier.busy(busy == "pw:" + slug))
                    }
                }
            }
            when (cur.kind) {
                "login" -> item {
                    val user = s?.username ?: cur.user
                    val rows = mutableListOf<@Composable () -> Unit>()
                    if (!user.isNullOrEmpty()) rows += { FieldRow(tr("Username"), { copy(user, tr("Username copied"), false) }) { PwValue(user) } }
                    if ("password" in cur.has) rows += {
                        val pw = s?.password
                        FieldRow(
                            tr("Password"),
                            { if (pw != null) copy(pw, tr("Password copied"), true) else unlock() },
                            trailing = if (pw == null) null else ({ TextButton(onClick = { revealed = !revealed }) { Text(if (revealed) tr("Hide") else tr("Reveal")) } }),
                        ) {
                            if (pw != null && revealed) Text(coloredPassword(pw), fontFamily = FontFamily.Monospace)
                            else PwValue("••••••••••••", mono = true)
                        }
                    }
                    if ("otp" in cur.has) rows += {
                        val raw = s?.otp
                        val spec = raw?.let { r -> runCatching { Totp.spec(r) }.getOrNull() }
                        if (raw != null && spec != null) {
                            val now = Ticker()
                            val code = runCatching { Totp.code(raw, now) }.getOrDefault("")
                            val left = Totp.secondsLeft(raw, now)
                            val grouped = if (code.length == 6) code.take(3) + " " + code.takeLast(3) else code
                            FieldRow(tr("One-time password"), { copy(code, tr("One-time code copied"), true) }, trailing = { Box(Modifier.padding(end = 8.dp)) { PwOtpRing(left, spec.period, 28.dp) } }) {
                                Text(grouped, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace, color = if (left <= 5) p.danger else p.ink)
                            }
                        } else FieldRow(tr("One-time password"), unlock) { PwValue("••• •••", mono = true, color = p.inkFaint) }
                    }
                    if (rows.isNotEmpty()) Group { rows.forEachIndexed { n, r -> if (n > 0) Line(); r() } }
                }
                "card" -> item {
                    val c = s?.card
                    Group {
                        if (c != null) {
                            var first = true
                            fun sep(): Boolean = (!first).also { first = false }
                            if (c.number.isNotEmpty()) {
                                sep()
                                FieldRow(tr("Card number"), { copy(c.number, tr("Card number copied"), true) }, trailing = { TextButton(onClick = { revealed = !revealed }) { Text(if (revealed) tr("Hide") else tr("Reveal")) } }) {
                                    PwValue(if (revealed) c.number.chunked(4).joinToString(" ") else "•••• •••• •••• " + c.number.takeLast(4), mono = true)
                                }
                            }
                            c.name?.takeIf { n -> n.isNotEmpty() }?.let { n -> if (sep()) Line(); FieldRow(tr("Cardholder"), { copy(n, tr("Name copied"), false) }) { PwValue(n) } }
                            if (c.expMonth != null && c.expYear != null) { if (sep()) Line(); FieldRow(tr("Expiry")) { PwValue("${c.expMonth}/${c.expYear}") } }
                            c.cvc?.takeIf { x -> x.isNotEmpty() }?.let { cvc -> if (sep()) Line(); FieldRow(tr("Security code"), { copy(cvc, tr("Security code copied"), true) }) { PwValue(if (revealed) cvc else "•••", mono = true) } }
                        } else {
                            FieldRow(tr("Card"), if (v.keep != null) unlock else null) { PwValue("•••• " + cur.last4.orEmpty(), mono = true) }
                            cur.exp?.let { e -> Line(); FieldRow(tr("Expiry")) { PwValue(e) } }
                        }
                    }
                }
                "passkey" -> item {
                    Group {
                        cur.hosts.firstOrNull()?.let { h -> FieldRow(tr("Website")) { PwValue(h) } }
                        passkeyUser?.takeIf { u -> u.isNotEmpty() }?.let { u -> if (cur.hosts.isNotEmpty()) Line(); FieldRow(tr("Account"), { copy(u, tr("Username copied"), false) }) { PwValue(u) } }
                    }
                }
            }
            s?.notes?.takeIf { n -> n.isNotEmpty() }?.let { notes ->
                item { Head(tr("Notes")) }
                item { Group { FieldRow(null, { copy(notes, tr("Notes copied"), false) }) { PwValue(notes) } } }
            }
            if (cur.urls.isNotEmpty()) {
                item { Head(tr("Websites")) }
                item {
                    Group {
                        cur.urls.forEachIndexed { n, u ->
                            if (n > 0) Line()
                            val rule = cur.urlRules?.get(u) ?: "anywhere"
                            val app = u.lowercase().startsWith("androidapp://")
                            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(u.removePrefix("https://").removePrefix("http://"), color = p.info, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(when (rule) { "exact" -> tr("Only exact host"); "never" -> tr("Never fill"); else -> tr("Anywhere on this site") }, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                                }
                                if (!app) TextButton(onClick = { runCatching { uri.openUri(if ("://" in u) u else "https://$u") } }) { Text(tr("Open")) }
                            }
                        }
                    }
                }
            }
            cur.folder?.takeIf { f -> f.isNotEmpty() }?.let { f -> item { Spacer8() }; item { Group { FieldRow(tr("Folder")) { PwValue(f) } } } }
            // AutoFill in Chrome on the computer: this login only fills (ui/ChromeAutofill.kt).
            if (cur.kind == "login" && !cur.archived) item { NoAutoSignInRow({ path, method, body -> vm.raw(path, method, body) }, cur.id) { row -> Column { Spacer8(); Group { row() } } } }
            item { Spacer8() }
            item {
                Group {
                    if (canRead && (list?.vaults?.size ?: 0) > 1) {
                        Text(tr("Move to…"), color = p.ink, modifier = Modifier.fillMaxWidth().clickable(enabled = busy == null) { moving = true }.padding(horizontal = 16.dp, vertical = 14.dp))
                        Line()
                    }
                    Text(tr("Delete"), color = p.danger, modifier = Modifier.fillMaxWidth().clickable(enabled = busy == null) { deleting = true }.padding(horizontal = 16.dp, vertical = 14.dp))
                }
            }
        }
        // Under the top bar: Android 13+ shows its own clipboard preview at the bottom, which would cover it there.
        toast?.let { t ->
            Text(
                t, color = p.onInk, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.align(Alignment.TopCenter).statusBarsPadding().padding(top = 72.dp).background(p.ink.copy(alpha = 0.9f), CircleShape).padding(horizontal = 16.dp, vertical = 9.dp),
            )
        }
    }
    if (editing) ItemEditor(vm, v, cur, busy != null) { editing = false }
    if (deleting) AlertDialog(
        onDismissRequest = { deleting = false },
        title = { Text(tr("Delete {name}?", "name" to cur.title.ifEmpty { tr("this item") })) },
        text = { Text(tr("It goes to the vault's archive; you can bring it back in Settings › Passwords and keys.")) },
        confirmButton = { TextButton(onClick = { deleting = false; vm.deletePassword(v, cur); onBack() }) { Text(tr("Delete"), color = p.danger) } },
        dismissButton = { TextButton(onClick = { deleting = false }) { Text(tr("Cancel")) } },
    )
    if (moving) MoveDialog(v, cur, onDismiss = { moving = false }) { to -> moving = false; vm.movePassword(v, cur, to); onBack() }
}

/**
 * All Items and Favorites (the iPhone's PwAllItemsView): every vault's items in one list with a search over all vaults,
 * a category filter (All Items only), favorites first. One approval opens every vault on this phone (the fingerprint
 * in the top bar), so the codes and the read views show.
 */
@Composable
fun PasswordAllItemsScreen(vm: VaultModel, favoritesOnly: Boolean, onItem: (String, String) -> Unit, onBack: () -> Unit) {
    val p = LocalPalette.current
    val list by Passwords.list.collectAsState()
    val all by Passwords.items.collectAsState()
    val open by Passwords.open.collectAsState()
    val busy by vm.busy.collectAsState()
    val note by vm.note.collectAsState()
    var query by remember { mutableStateOf("") }
    var category by remember { mutableStateOf("all") }
    val vaults = list?.vaults.orEmpty()
    val entries = vaults.flatMap { v -> all[v.slug]?.items.orEmpty().filter { !it.archived && (!favoritesOnly || it.favorite) }.map { v to it } }
        .filter { category == "all" || it.second.kind == category }
    val hits = SearchMatch.filter(entries, query) { (v, i) -> listOf(i.title, i.user, v.name, i.folder) + i.hosts }
        .sortedWith(compareBy(pwOrder) { it.second })
    val shut = vaults.any { it.keep != null && it.slug !in open }
    Page(
        if (favoritesOnly) tr("Favorites") else tr("All Items"), onBack,
        actions = {
            if (shut) IconButton(onClick = { vm.openAllPasswords() }, enabled = busy == null) {
                Icon(LineIcons.Fingerprint, tr("Open with fingerprint or face"), Modifier.size(IconSize.bar).busy(busy == "pw:*"))
            }
        },
    ) {
        item { NoteRow(note) }
        item { SearchField(query, { query = it }, tr("Search all vaults"), Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) }
        if (!favoritesOnly) item {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("all" to tr("All"), "login" to tr("Logins"), "card" to tr("Cards"), "passkey" to tr("Passkeys"), "note" to tr("Notes")).forEach { (k, label) ->
                    Chip(label, category == k, { category = k }, size = PartSize.sm, role = Role.RadioButton)
                }
            }
        }
        when {
            list == null -> item { SkeletonRows(5, leading = SkeletonLeading.ICON) }
            hits.isEmpty() -> item {
                if (query.isNotBlank()) SearchEmpty(query, tr("items"), { query = "" })
                else Text(
                    if (favoritesOnly) tr("No favorites yet. Tap the star on any item to pin it here and at the top of AutoFill.") else tr("No items yet."),
                    color = p.inkMuted, modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                )
            }
            else -> hits.forEach { (v, i) ->
                item(key = "all-" + v.slug + "/" + i.id) {
                    PwItemRow(i, v.name, query, unlocked = v.slug in open, slug = v.slug) { onItem(v.slug, i.id) }
                }
            }
        }
    }
}
