package dev.taskdesk.mobile.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Paint
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.CatalogRules
import dev.taskdesk.mobile.CatalogRules.Field
import dev.taskdesk.mobile.ConnectorRules
import dev.taskdesk.mobile.SvgIcon
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.CatalogAnswer
import dev.taskdesk.mobile.api.CatalogEntry
import dev.taskdesk.mobile.api.CatalogQuery
import dev.taskdesk.mobile.api.ConnectMissing
import dev.taskdesk.mobile.api.ConnectRequest
import dev.taskdesk.mobile.api.catalog
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Settings › Connectors › Connect a service: the whole catalog (docs/connectors-catalog.md "The Connectors page", the
 * chosen "list with filters" with the filters as chips): Featured tiles, a search over every source with its total and
 * pages, chips for source, sign-in kind and category with their counts, and the results, with a search the official MCP
 * Registry's apart after the others. Every source has the same neutral label and the same No guarantee note. An entry
 * opens its detail sheet with the connect form ([ConnectSheet]). The web's ConnectorCatalog and the iPhone's LoginsView
 * show the same.
 */
@Stable
class CatalogModel(private val api: Api, private val scope: CoroutineScope) {
    var query by mutableStateOf(CatalogQuery())
        private set
    /** The first page of the current query (facets, Featured, total); null until it is there. */
    var answer by mutableStateOf<CatalogAnswer?>(null)
        private set
    var entries by mutableStateOf<List<CatalogEntry>>(emptyList())
        private set
    var next by mutableStateOf<String?>(null)
        private set
    var loading by mutableStateOf(true)
        private set
    var loadingMore by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    private var job: Job? = null

    /** Load the first page of `q` (after `wait` ms: typing waits for a pause). */
    fun load(q: CatalogQuery = query, wait: Long = 0) {
        query = q
        job?.cancel()
        job = scope.launch {
            if (wait > 0) delay(wait)
            loading = true
            try {
                val a = api.catalog(q)
                answer = a; entries = a.entries; next = a.next; error = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message ?: tr("It did not load.")
            }
            loading = false
        }
    }

    /** The next page, added below. */
    fun more() {
        val cursor = next ?: return
        if (loadingMore) return
        val q = query
        scope.launch {
            loadingMore = true
            runCatching { api.catalog(q, cursor) }
                .onSuccess { a -> if (q == query) { entries = entries + a.entries.filter { e -> entries.none { it.id == e.id } }; next = a.next } }
                .onFailure { error = it.message }
            loadingMore = false
        }
    }

    fun search(text: String) = load(query.copy(q = text), wait = if (text.isBlank()) 0 else 350)

    fun toggle(facet: String, value: String) {
        fun Set<String>.flip() = if (value in this) this - value else this + value
        load(when (facet) {
            "source" -> query.copy(source = query.source.flip())
            "kind" -> query.copy(kind = query.kind.flip())
            else -> query.copy(category = query.category.flip())
        })
    }

    fun clear() = load(CatalogQuery())
}

/** The catalog's items on the Connectors page (inside its LazyColumn). */
@OptIn(ExperimentalLayoutApi::class)
internal fun LazyListScope.catalogSection(
    api: Api, m: CatalogModel, offline: Boolean, busy: String?,
    /** Opens the entry's sheet: its details, with the connect form when `form`. */
    onOpen: (CatalogEntry, Boolean) -> Unit,
    /** Connect on a row: at once when [CatalogRules.oneClick], else its sheet with the form. */
    onConnect: (CatalogEntry) -> Unit,
    onAddress: (String) -> Unit,
) {
    val a = m.answer
    // Featured: the top connectors as tiles (only on the first page without a search).
    val featured = a?.featured.orEmpty()
    if (!m.query.filtered && (featured.isNotEmpty() || a == null)) {
        item(key = "catalog-featured-head") {
            Column {
                Head(tr("Featured"))
                Text(tr("Picked by Dreamshift from the most used MCP servers worldwide."), style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkMuted,
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 6.dp))
            }
        }
        item(key = "catalog-featured") {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                if (a == null) repeat(5) { Column(Modifier.width(76.dp).padding(4.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) { Skeleton(width = 44.dp, height = 44.dp, radius = 10.dp); Skeleton(width = 52.dp, height = 10.dp) } }
                else featured.forEach { e -> FeaturedTile(api, e) { onOpen(e, e.connected.isEmpty()) } }
            }
        }
    }
    item(key = "catalog-search") {
        val p = LocalPalette.current
        var text by remember { mutableStateOf(m.query.q) }
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SearchField(text, { text = it; m.search(it) },
                a?.facets?.source?.values?.sum()?.takeIf { it > 0 }?.let { tr("Search {n} connectors", "n" to "%,d".format(it)) } ?: tr("Search connectors"))
            FacetChips(tr("Source##catalog"), "source", a?.facets?.source, CatalogRules.SOURCES, m.query.source, CatalogRules::sourceLabel, m)
            FacetChips(tr("Sign-in"), "kind", a?.facets?.kind?.let(CatalogRules::kindCounts), CatalogRules.KINDS, m.query.kind, CatalogRules::kindLabel, m)
            FacetChips(tr("Category"), "category", a?.facets?.category, CatalogRules.CATEGORIES, m.query.category, CatalogRules::categoryLabel, m)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (a != null) Text(if (a.total == 1) tr("1 connector") else tr("{n} connectors", "n" to "%,d".format(a.total)), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                if (m.loading && a != null) ShimmerMark(size = 12.dp)
                Spacer(Modifier.weight(1f))
                if (m.query.source.isNotEmpty() || m.query.kind.isNotEmpty() || m.query.category.isNotEmpty())
                    TextButton(onClick = { m.load(m.query.copy(source = emptySet(), kind = emptySet(), category = emptySet())) }) { Text(tr("Clear filters")) }
            }
            if (a?.indexing == true) ShimmerText(tr("The MCP Registry is still loading on this server: the list grows by itself."), style = MaterialTheme.typography.bodySmall)
            a?.warning?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.warn) }
        }
    }
    m.error?.let { e ->
        item(key = "catalog-error") {
            Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(e, Modifier.weight(1f), color = LocalPalette.current.danger, style = MaterialTheme.typography.bodyMedium)
                TextButton(onClick = { m.load() }, enabled = !offline) { Text(tr("Try again")) }
            }
        }
    }
    if (a == null || (m.loading && m.entries.isEmpty())) {
        if (m.error == null) item(key = "catalog-loading") { SkeletonRows(5, label = tr("Loading connectors…"), leading = SkeletonLeading.ICON, trailing = SkeletonTrailing.BADGE) }
    } else if (m.entries.isEmpty()) {
        item(key = "catalog-empty") {
            if (m.query.q.isNotBlank()) SearchEmpty(m.query.q, tr("connectors"), { m.clear() })
            else Foot(tr("No connector matches these filters."))
        }
    } else {
        // Connected, then the rest by popularity ("Popular", "Results" with a search), then (only with a search or the
        // source filter) the official MCP Registry's entries in a group of their own.
        CatalogRules.groups(m.entries, m.query.q.isNotBlank()).forEach { g ->
            item(key = "catalog-${g.id}-head") { Head(g.title) }
            item(key = "catalog-${g.id}") { CatalogPanel(api, g.entries, offline, busy, onOpen, onConnect) }
        }
        if (m.next != null) item(key = "catalog-more") {
            Box(Modifier.fillMaxWidth().padding(8.dp), contentAlignment = Alignment.Center) {
                TextButton(onClick = { m.more() }, enabled = !m.loadingMore && !offline) {
                    Text(tr("Show {n} more", "n" to "%,d".format((a.total - m.entries.size).coerceAtLeast(0))), Modifier.busy(m.loadingMore))
                }
            }
        }
    }
    // Paste an address or a manifest: any MCP server's https address, or a connector manifest's.
    item(key = "catalog-address-head") { Head(tr("Paste an address or a manifest")) }
    item(key = "catalog-address") {
        var text by remember { mutableStateOf("") }
        val ok = CatalogRules.address(text)
        Panel {
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(text, { text = it }, Modifier.weight(1f), singleLine = true, placeholder = { Text("https://…") }, // i18n-ignore: an address
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false))
                TextButton(onClick = { ok?.let { onAddress(it); text = "" } }, enabled = ok != null && !offline) { Text(tr("Add"), fontWeight = FontWeight.SemiBold) }
            }
            if (text.isNotBlank() && ok == null) Text(tr("An https address of an MCP server or of a connector manifest."), style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.danger)
        }
    }
    item(key = "catalog-address-foot") { Foot(tr("An MCP server's address or a manifest's. You see what it asks for before it connects.")) }
}

/** One facet's chips in a row that scrolls sideways, each with its count. */
@Composable
private fun FacetChips(title: String, facet: String, counts: Map<String, Int>?, order: List<String>, picked: Set<String>, label: (String) -> String, m: CatalogModel) {
    val p = LocalPalette.current
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, Modifier.width(64.dp), style = MaterialTheme.typography.labelMedium, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (counts == null) repeat(3) { Skeleton(width = 72.dp, height = 28.dp, radius = 14.dp) }
            else CatalogRules.chips(counts, order, picked).forEach { (v, n) ->
                Chip("${label(v)} · ${"%,d".format(n)}", on = v in picked, onClick = { m.toggle(facet, v) }, size = PartSize.sm)
            }
        }
    }
}

@Composable
private fun FeaturedTile(api: Api, e: CatalogEntry, onClick: () -> Unit) {
    val p = LocalPalette.current
    Column(
        Modifier.width(76.dp).clip(RoundedCornerShape(10.dp)).clickable(role = Role.Button, onClick = onClick).padding(4.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box {
            ConnectorIcon(api, e, 44.dp)
            if (e.connected.isNotEmpty()) Box(Modifier.align(Alignment.BottomEnd).size(14.dp).background(p.live, RoundedCornerShape(7.dp)).border(2.dp, p.bg, RoundedCornerShape(7.dp)))
        }
        Text(e.title, style = MaterialTheme.typography.labelMedium, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
        Text(if (e.connected.isNotEmpty()) tr("Connected") else CatalogRules.kindLabel(e.auth.kind), style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
    }
}

@Composable
private fun CatalogPanel(api: Api, list: List<CatalogEntry>, offline: Boolean, busy: String?, onOpen: (CatalogEntry, Boolean) -> Unit, onConnect: (CatalogEntry) -> Unit) {
    val p = LocalPalette.current
    Panel {
        list.forEachIndexed { i, e ->
            if (i > 0) HorizontalDivider(color = p.line)
            CatalogRow(api, e, offline, busy == e.id, busy != null, { onOpen(e, false) }, { onConnect(e) })
        }
    }
}

/** A result: icon, title; the source as plain text, publisher and what it does; sign-in kind, tools and stars; Connect
 *  (Add account when connected and it has accounts, Connected otherwise). A tap on the row opens its details. */
@Composable
private fun CatalogRow(api: Api, e: CatalogEntry, offline: Boolean, connecting: Boolean, anyBusy: Boolean, onOpen: () -> Unit, onConnect: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = tr("Details"), onClick = onOpen).padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        ConnectorIcon(api, e, 32.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(e.title, color = p.ink, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(CatalogRules.rowLine(e), style = MaterialTheme.typography.bodySmall, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(CatalogRules.rowMeta(e), Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
                CatalogRules.stars(e.stars)?.let { st -> Text("· ★ $st", style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1) } // i18n-ignore: a number
            }
        }
        if (e.connected.isNotEmpty() && !e.accounts) Badge(tr("Connected"), BadgeTone.ok, size = BadgeSize.sm)
        else if (e.connected.isNotEmpty()) OutlinedButton(onClick = onConnect, enabled = !anyBusy && !offline) { Text(if (connecting) tr("Connecting…") else tr("Add account"), Modifier.busy(connecting), color = p.ink) }
        else TextButton(onClick = onConnect, enabled = !anyBusy && !offline) { Text(if (connecting) tr("Connecting…") else tr("Connect"), Modifier.busy(connecting), fontWeight = FontWeight.SemiBold) }
    }
}

@Composable
private fun SourceBadge(e: CatalogEntry) {
    val s = CatalogRules.sourceOf(e)
    Badge(CatalogRules.sourceLabel(s), BadgeTone.outline, size = BadgeSize.sm)
}

/** The open sheet: its entry, whether it opens with the form, and what a Connect without the form said is missing. */
data class CatalogSheet(val e: CatalogEntry, val form: Boolean, val missing: ConnectMissing? = null)

/** What a Connect from the sheet ended in: close the sheet, or keep it open with what is missing or went wrong. */
sealed class SheetOutcome {
    object Close : SheetOutcome()
    data class Missing(val error: String, val missing: ConnectMissing) : SheetOutcome()
    data class Failed(val error: String) : SheetOutcome()
}

/**
 * An entry's detail sheet: who publishes it, its source, where it runs, how it signs in, its tools and the note or
 * warning of its source; then the connect form built only from its `auth` and `vars` (a secure field per key with its
 * help and key page, a field per value, the account name when it has `accounts`, the OAuth app's client id and secret,
 * the level), Connect (POST /api/connectors/connect) and Do it for me (an agent chat connects it).
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun ConnectSheet(
    api: Api,
    e: CatalogEntry,
    asksYou: Boolean,
    offline: Boolean,
    /** Opens with the connect form (else the details first, Connect shows the form). */
    startForm: Boolean,
    /** What a Connect without the form (one tap, a pasted address) said is still missing. */
    startMissing: ConnectMissing?,
    onConnect: suspend (ConnectRequest) -> SheetOutcome,
    onDoItForMe: suspend () -> Unit,
    onDismiss: () -> Unit,
) {
    val p = LocalPalette.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var missing by remember(e.id) { mutableStateOf(startMissing) }
    var form by remember(e.id) { mutableStateOf(startForm || startMissing != null) }
    val fields = remember(e.id, missing) { CatalogRules.fields(e, missing) }
    val values = remember(e.id) { mutableStateMapOf<String, String>().apply { CatalogRules.fields(e).forEach { f -> f.default?.let { put(f.id, it) } } } }
    var marked by remember(e.id) { mutableStateOf(startMissing?.let(CatalogRules::missingIds).orEmpty()) }
    var level by remember(e.id) { mutableStateOf(CatalogRules.startLevel(e, asksYou)) }
    var busy by remember(e.id) { mutableStateOf<String?>(null) }
    var error by remember(e.id) { mutableStateOf<String?>(null) }

    fun connect() {
        val empty = CatalogRules.empty(fields, values)
        if (empty.isNotEmpty()) { marked = empty; error = tr("Still needed: {what}", "what" to fields.filter { it.id in empty }.joinToString(", ") { it.label }); return }
        val v = { k: Field.Kind -> fields.filter { it.kind == k }.associate { it.name to (values[it.id] ?: "") } }
        val r = ConnectRequest(
            id = e.id,
            account = values["${Field.Kind.ACCOUNT.name}:account"].orEmpty(),
            email = values["${Field.Kind.EMAIL.name}:email"].orEmpty(),
            vars = v(Field.Kind.VAR), keys = v(Field.Kind.KEY),
            clientId = values["${Field.Kind.CLIENT_ID.name}:clientId"].orEmpty(),
            clientSecret = values["${Field.Kind.CLIENT_SECRET.name}:clientSecret"].orEmpty(),
            level = level,
        )
        scope.launch {
            busy = "connect"; error = null
            when (val o = onConnect(r)) {
                SheetOutcome.Close -> Unit
                is SheetOutcome.Missing -> { missing = o.missing; marked = CatalogRules.missingIds(o.missing); error = null }
                is SheetOutcome.Failed -> error = o.error
            }
            busy = null
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = p.bg) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                ConnectorIcon(api, e, 44.dp)
                Column(Modifier.weight(1f)) {
                    Text(e.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = p.ink)
                    Text(listOfNotNull(e.publisher?.name, e.publisher?.domain).filter { it.isNotBlank() }.joinToString(" · ").ifEmpty { e.id }, style = MaterialTheme.typography.bodySmall, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                SourceBadge(e)
            }
            if (e.about.isNotBlank()) Text(e.about, style = MaterialTheme.typography.bodyMedium, color = p.ink)
            // Where it comes from and No guarantee: the same note for every source, neutral.
            Row(Modifier.fillMaxWidth().background(p.surfaceStrong, RoundedCornerShape(10.dp)).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(LineIcons.Info, null, Modifier.size(IconSize.row), tint = p.inkMuted)
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    CatalogRules.sourceNote(e)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.ink) }
                    Text(CatalogRules.noGuarantee(), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                }
            }
            Column(Modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 6.dp)) {
                val rows = listOfNotNull(
                    tr("Publisher") to CatalogRules.publisherText(e),
                    tr("Source##catalog") to CatalogRules.sourceLabel(CatalogRules.sourceOf(e)) + (e.registryName?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""),
                    CatalogRules.runs(e)?.let { tr("Runs") to it },
                    tr("Sign-in") to "${CatalogRules.kindLabel(e.auth.kind)} · ${CatalogRules.kindAbout(e.auth.kind)}",
                    CatalogRules.toolsText(e.tools)?.let { tr("Tools") to it },
                    e.stars?.let { tr("Stars") to CatalogRules.starsLine(it) },
                    tr("Category") to CatalogRules.categoryLabel(e.category),
                    e.connected.takeIf { it.isNotEmpty() }?.let { tr("Connected") to it.joinToString(", ") },
                )
                rows.forEachIndexed { i, (k, v) ->
                    if (i > 0) HorizontalDivider(color = p.line)
                    Row(Modifier.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(k, Modifier.width(96.dp), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                        Text(v, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = p.ink)
                    }
                }
            }
            e.note?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkMuted) }

            // The connect form, from the entry's auth and vars only.
            if (form) {
                Text(tr("Connect {name}", "name" to e.title), style = MaterialTheme.typography.labelLarge, color = p.inkFaint, modifier = Modifier.padding(top = 8.dp))
                if (e.auth.kind == "oauth-app") Text(tr("The sign-in needs an OAuth app of your own at the service. Its redirect address shows in this form on your computer; Do it for me makes the app with you."), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                fields.forEach { f ->
                    val bad = f.id in marked
                    val needed: (@Composable () -> Unit)? = if (bad) { { Text(tr("Needed")) } } else null
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        OutlinedTextField(
                            values[f.id] ?: "", { values[f.id] = it; marked = marked - f.id }, Modifier.fillMaxWidth(), singleLine = true,
                            label = { Text(if (f.required || f.kind != Field.Kind.VAR) f.label else "${f.label} (${tr("optional")})") },
                            isError = bad,
                            visualTransformation = if (f.secure) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
                            keyboardOptions = KeyboardOptions(keyboardType = if (f.secure) KeyboardType.Password else if (f.kind == Field.Kind.EMAIL) KeyboardType.Email else KeyboardType.Text, autoCorrectEnabled = false),
                            supportingText = needed,
                        )
                        f.help?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkMuted) }
                        f.url?.let { u -> TextButton(onClick = { dev.taskdesk.mobile.setup.openUrl(ctx, u) }) { Text(tr("Open the key page"), fontWeight = FontWeight.SemiBold) } }
                        if (f.kind == Field.Kind.KEY) Text(tr("It goes into your key store and never shows again."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                    }
                }
                // The level: how agents may use it ("Asks you" only on a shared server).
                Text(tr("For agents"), style = MaterialTheme.typography.labelLarge, color = p.inkFaint)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    CatalogRules.LEVELS.forEach { l ->
                        Chip(tr(ConnectorRules.levelText(l)), on = level == l, onClick = { level = l }, role = Role.RadioButton, enabled = l != "approval" || asksYou)
                    }
                }
                Text(CatalogRules.levelAbout(level, asksYou = true), style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
                if (!asksYou) Text(CatalogRules.levelAbout("approval", asksYou = false), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                missing?.let { Text(CatalogRules.stillNeeded(it), style = MaterialTheme.typography.bodyMedium, color = p.warn) }
            }
            error?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = p.danger) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(onClick = { scope.launch { busy = "agent"; onDoItForMe(); busy = null } }, enabled = busy == null && !offline) {
                    Text(tr("Do it for me"), Modifier.busy(busy == "agent"), color = p.ink)
                }
                if (form) Button(onClick = { connect() }, enabled = busy == null && !offline, modifier = Modifier.weight(1f)) {
                    Text(if (busy == "connect") tr("Connecting…") else tr("Connect"), Modifier.busy(busy == "connect"), fontWeight = FontWeight.SemiBold)
                } else Button(onClick = { form = true }, enabled = !offline, modifier = Modifier.weight(1f)) {
                    Text(if (e.connected.isNotEmpty()) tr("Add account") else tr("Connect"), fontWeight = FontWeight.SemiBold)
                }
            }
            Text(tr("A Dreamshift chat connects it for you, step by step"), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
    }
}

/** An entry's icon on a light tile (the same address the web loads, with the phone's token); its first letter while it
 *  has none or it does not load, the shimmer while it loads. */
@Composable
internal fun ConnectorIcon(api: Api, e: CatalogEntry, size: Dp) {
    val p = LocalPalette.current
    val px = with(LocalDensity.current) { size.roundToPx() }
    val path = e.icon?.takeIf { !api.demo && (it.startsWith("/connectors/") || it.startsWith("/connector-icons/")) }
    val img by produceState<Pair<Boolean, ImageBitmap?>>(path == null to null, path, px) {
        value = true to path?.let { CatalogIcons.load(api, it, px) }
    }
    val shape = RoundedCornerShape(size / 4.5f)
    Box(Modifier.size(size).clip(shape).background(Color.White, shape).border(0.5.dp, p.line, shape), contentAlignment = Alignment.Center) {
        val (done, bmp) = img
        when {
            !done -> Box(Modifier.size(size).shimmer())
            bmp != null -> Image(bmp, e.title, Modifier.size(size * 0.72f))
            else -> Text(CatalogRules.letter(e), color = Color(0xFF5C5C66), fontWeight = FontWeight.SemiBold, style = if (size >= 40.dp) MaterialTheme.typography.titleMedium else MaterialTheme.typography.labelLarge)
        }
    }
}

/** Icons in memory (per address and size); SVG drawn with SvgIcon, PNG and other images decoded. */
internal object CatalogIcons {
    private val cache = LruCache<String, ImageBitmap>(96)
    private val failed = java.util.Collections.synchronizedSet(mutableSetOf<String>())

    suspend fun load(api: Api, path: String, px: Int): ImageBitmap? {
        val key = "$path@$px"
        cache.get(key)?.let { return it }
        if (path in failed) return null
        return withContext(Dispatchers.IO) {
            runCatching {
                Api.http.newCall(api.iconRequest(path)).execute().use { r ->
                    if (!r.isSuccessful) return@use null
                    val type = r.header("content-type").orEmpty()
                    val bytes = r.body?.bytes() ?: return@use null
                    if (bytes.size > 512 * 1024) return@use null
                    val svg = "svg" in type || path.endsWith(".svg") || String(bytes, 0, minOf(bytes.size, 200)).trimStart().startsWith("<")
                    if (svg) SvgIcon.parse(String(bytes, Charsets.UTF_8))?.let { draw(it, px) }
                    else BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
                }
            }.getOrNull()
        }.also { if (it != null) cache.put(key, it) else failed += path }
    }

    /** The icon fitted into a square of `px`, centred. */
    fun draw(icon: SvgIcon.Icon, px: Int): ImageBitmap {
        val bmp = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(bmp)
        val s = minOf(px / icon.width, px / icon.height)
        c.translate((px - icon.width * s) / 2f, (px - icon.height * s) / 2f)
        c.scale(s, s)
        c.translate(-icon.x, -icon.y)
        for (sh in icon.shapes) {
            val path = runCatching { PathParser().parsePathString(sh.d).toPath().asAndroidPath() }.getOrNull() ?: continue
            path.fillType = if (sh.evenOdd) android.graphics.Path.FillType.EVEN_ODD else android.graphics.Path.FillType.WINDING
            val m = sh.m
            path.transform(android.graphics.Matrix().apply { setValues(floatArrayOf(m[0].toFloat(), m[2].toFloat(), m[4].toFloat(), m[1].toFloat(), m[3].toFloat(), m[5].toFloat(), 0f, 0f, 1f)) })
            sh.fill?.let { col -> c.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = col.toInt() }) }
            sh.stroke?.let { col ->
                val scale = kotlin.math.sqrt(kotlin.math.abs(m[0] * m[3] - m[1] * m[2])).toFloat()
                c.drawPath(path, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = col.toInt(); strokeWidth = sh.strokeWidth * scale; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND })
            }
        }
        return bmp.asImageBitmap()
    }
}
