package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.CatalogAnswer
import dev.taskdesk.mobile.api.CatalogEntry
import dev.taskdesk.mobile.api.ConnectAnswer
import dev.taskdesk.mobile.api.ConnectMissing
import dev.taskdesk.mobile.api.json

/**
 * The rules of Settings › Connectors' catalog (docs/connectors-catalog.md "The Connectors page"; the web's and the
 * iPhone's page show the same): neutral sources and their notes, the labels of the filters, the groups of the results, the
 * connect form built only from an entry's `auth` and `vars`, and what follows a Connect. Nothing here names a service.
 */
object CatalogRules {
    fun parse(text: String): CatalogAnswer = json.decodeFromString(CatalogAnswer.serializer(), text)

    /** An entry's source, a key of `facets.source`: dreamshift (set up by Dreamshift), team, github (GitHub's MCP
     *  Registry, the main list), registry (the official MCP Registry) or url. Which sources there are comes from the
     *  server; a key the app does not know yet still shows. */
    fun sourceOf(e: CatalogEntry): String = e.source.ifBlank { "dreamshift" }

    /** The source whose entries come only with a search, after the others, in a group of their own. */
    const val REGISTRY = "registry"

    /** A group of results: its id (connected, main, registry) and its title. */
    data class Group(val id: String, val title: String, val entries: List<CatalogEntry>)

    /** The results in their groups (the web's `groupResults`): Connected, then the rest in the server's order (by
     *  popularity; "Popular", "Results" while a search is on), then the official MCP Registry's entries (they come only
     *  with a search or when picked) in a group of their own. Empty groups are left out. */
    fun groups(entries: List<CatalogEntry>, searching: Boolean): List<Group> {
        val connected = entries.filter { it.connected.isNotEmpty() }
        val rest = entries.filter { it.connected.isEmpty() }
        return listOf(
            Group("connected", tr("Connected"), connected),
            Group("main", if (searching) tr("Results") else tr("Popular"), rest.filter { sourceOf(it) != REGISTRY }),
            Group("registry", tr("Official MCP Registry"), rest.filter { sourceOf(it) == REGISTRY }),
        ).filter { it.entries.isNotEmpty() }
    }

    /** Set up by Dreamshift or the team (not an entry of a registry or an address). */
    fun setUpHere(e: CatalogEntry): Boolean = sourceOf(e) in SET_UP_HERE
    private val SET_UP_HERE = setOf("dreamshift", "team")

    /** Connect can go at once (one tap, no form): nothing to fill in, and set up by Dreamshift or the team. An entry of
     *  a registry or an address opens its sheet first, so its source and "No guarantee" are read before it connects. */
    fun oneClick(e: CatalogEntry): Boolean =
        e.auth.keys.isEmpty() && e.vars.none { it.required && it.default.isNullOrBlank() } && !e.accounts && e.auth.kind !in setOf("account", "oauth-app") && setUpHere(e)

    /** The level a new connector starts at: one not set up here starts at "Asks you" where that exists (a shared
     *  server), else "Fills at once". */
    fun startLevel(e: CatalogEntry, asksYou: Boolean): String = if (asksYou && !setUpHere(e)) "approval" else "free"

    /** The order the source chips prefer; any other key of the facets follows by its count. */
    val SOURCES = listOf("dreamshift", "team", "github", "registry", "url")
    /** Sign-in kinds as chips: "oauth" counts cimd too (one chip, "Sign-in"). */
    val KINDS = listOf("oauth", "key", "oauth-app", "account", "none")
    val CATEGORIES = listOf("work", "tasks", "code", "cloud", "sales", "money", "data", "design", "web", "auto", "other")

    /** One facet's chips: the known values in their order, then any other value by its count; a value with no entry left
     *  shows only while it is picked. */
    fun chips(counts: Map<String, Int>, order: List<String>, picked: Set<String>): List<Pair<String, Int>> {
        val known = order.map { it to (counts[it] ?: 0) }
        val rest = counts.filterKeys { it !in order }.toList().sortedByDescending { it.second }
        return (known + rest).filter { (v, n) -> n > 0 || v in picked }
    }

    /** The sign-in facet's counts with cimd folded into oauth ("Sign-in"). */
    fun kindCounts(counts: Map<String, Int>): Map<String, Int> {
        val cimd = counts["cimd"] ?: return counts
        return (counts - "cimd") + ("oauth" to ((counts["oauth"] ?: 0) + cimd))
    }

    /** A source's neutral label (chips, row badges, the detail sheet); a key the app does not know yet shows as it is. */
    fun sourceLabel(source: String): String = SOURCE_LABELS[source]?.let { tr(it) } ?: source.replaceFirstChar { it.uppercase() }
    private val SOURCE_LABELS = mapOf(
        "dreamshift" to "Set up by Dreamshift", "team" to "Your team", "github" to "GitHub's MCP Registry",
        "registry" to "Official MCP Registry", "url" to "Your address",
    )

    /** Where an entry comes from, one line (the detail sheet and the connect form); null for a source the app does not know. */
    fun sourceNote(e: CatalogEntry): String? = when (sourceOf(e)) {
        "github" -> tr("From GitHub's MCP Registry. GitHub picks its entries (partners and the community) and sorts them by stars; it does not check them for security.")
        "registry" -> tr("From the official MCP Registry. Anyone can publish there; it only checks who owns the name.")
        "dreamshift" -> tr("Set up by Dreamshift: how this server signs in and runs here.")
        "team" -> tr("Added by your team.")
        "url" -> tr("An address you added.")
        else -> null
    }

    /** The same line under every entry, whatever its source. */
    fun noGuarantee(): String = tr("No guarantee: Dreamshift does not check connectors. Connect only what you trust.")

    /** GitHub stars, short: 950, 1.2K, 18K (the web's compact number). */
    fun stars(n: Int?): String? = when {
        n == null || n < 0 -> null
        n < 1000 -> "$n"
        n < 1_000_000 -> "%.1fK".format(java.util.Locale.ROOT, n / 1000.0).replace(".0K", "K")
        else -> "%.1fM".format(java.util.Locale.ROOT, n / 1_000_000.0).replace(".0M", "M")
    }

    /** The stars in full, for the sheet: "1,234 stars on GitHub". */
    fun starsLine(n: Int): String = tr("{n} stars on GitHub", "n" to "%,d".format(n))

    /** How it signs in, in a word (the web's `KINDS`); an unknown kind counts as none. */
    fun kindLabel(kind: String): String = when (kind) {
        "oauth", "cimd" -> tr("Sign-in")
        "key" -> tr("API key")
        "oauth-app" -> tr("Own app")
        "account" -> tr("Account")
        else -> tr("No sign-in")
    }

    /** How it signs in, one line. */
    fun kindAbout(kind: String): String = when (kind) {
        "oauth", "cimd" -> tr("Sign in in the browser")
        "key" -> tr("A key you make at the service")
        "oauth-app" -> tr("An OAuth app of your own: its client id and secret, then the sign-in")
        "account" -> tr("Your account's address, then the provider's sign-in")
        else -> tr("Nothing to sign in to")
    }

    fun categoryLabel(category: String): String = when (category) {
        "work" -> tr("Mail, chat and files")
        "tasks" -> tr("Projects and docs")
        "code" -> tr("Code and dev tools")
        "cloud" -> tr("Hosting and databases")
        "sales" -> tr("Sales, marketing and support")
        "money" -> tr("Payments")
        "data" -> tr("Analytics and monitoring")
        "design" -> tr("Design, sites and media")
        "web" -> tr("Search and web")
        "auto" -> tr("Automation")
        "other" -> tr("Other")
        else -> category
    }

    fun toolsText(n: Int?): String? = when {
        n == null -> null
        n == 1 -> tr("1 tool")
        else -> tr("{n} tools", "n" to n)
    }

    /** Who publishes it, for the sheet: "Linear, linear.app", or "Not stated". */
    fun publisherText(e: CatalogEntry): String =
        listOfNotNull(e.publisher?.name?.takeIf { it.isNotBlank() }, e.publisher?.domain?.takeIf { it.isNotBlank() }).joinToString(", ").ifEmpty { tr("Not stated") }

    /** A row's second line: the source as plain text, then who publishes it and what it does. */
    fun rowLine(e: CatalogEntry): String = listOfNotNull(
        sourceLabel(sourceOf(e)),
        e.publisher?.domain?.takeIf { it.isNotBlank() } ?: e.publisher?.name?.takeIf { it.isNotBlank() },
        e.about.takeIf { it.isNotBlank() },
    ).joinToString(" · ")

    /** A row's third line: how it signs in and its tools (the stars follow, small). */
    fun rowMeta(e: CatalogEntry): String = listOfNotNull(kindLabel(e.auth.kind), toolsText(e.tools)).joinToString(" · ")

    /** Where it runs, when the entry says (its `server`): a remote server's host, or a package run on this side. */
    fun runs(e: CatalogEntry): String? {
        val s = e.server ?: return null
        s.url?.takeIf { it.isNotBlank() }?.let { u -> return tr("On {host}", "host" to (runCatching { java.net.URI(u).authority }.getOrNull()?.takeIf { it.isNotBlank() } ?: u)) }
        val name = s.pkg?.name?.takeIf { it.isNotBlank() } ?: return null
        val what = "${s.pkg?.type ?: "package"} $name" // i18n-ignore: a package's type and name
        return tr("On your connectors' side: {what}", "what" to what)
    }

    /** The levels of the form, all three ("Asks you" can be picked only on a shared server, where the approval goes to
     *  the person's phone). */
    val LEVELS = listOf("free", "approval", "never")

    /** A level's one line. */
    fun levelAbout(level: String, asksYou: Boolean): String = when (level) {
        "free" -> tr("Your agents use it without asking you")
        "approval" -> if (asksYou) tr("Each chat asks you first, on your phone (face or fingerprint)") else tr("“Asks you” needs Dreamshift on a shared server: the approval goes to your phone.")
        else -> tr("Turned off for agents: no chat gets it")
    }

    /** A field of the connect form. */
    data class Field(val kind: Kind, val name: String, val label: String, val help: String? = null, val url: String? = null, val required: Boolean = false, val default: String? = null) {
        enum class Kind { ACCOUNT, EMAIL, KEY, VAR, CLIENT_ID, CLIENT_SECRET }
        val secure: Boolean get() = kind == Kind.KEY || kind == Kind.CLIENT_SECRET
        /** The id of its value in the form (a key and a var may share a name). */
        val id: String get() = "${kind.name}:$name"
    }

    /** The form from the entry's `auth` and `vars` only, plus what a 400 named that the entry did not (a pasted address). */
    fun fields(e: CatalogEntry, missing: ConnectMissing? = null): List<Field> = buildList {
        if (e.accounts) add(Field(Field.Kind.ACCOUNT, "account", tr("Account name"), tr("A short name for this account (lower-case letters, digits, dashes), for more than one account of the service")))
        if (e.auth.kind == "account") add(Field(Field.Kind.EMAIL, "email", tr("Account address")))
        val keys = e.auth.keys.map { it.name }.toSet()
        e.auth.keys.forEach { k -> add(Field(Field.Kind.KEY, k.name, k.label?.takeIf { it.isNotBlank() } ?: k.name, k.help?.takeIf { it.isNotBlank() }, k.url?.takeIf { it.startsWith("https://") }, required = true)) }
        missing?.keys.orEmpty().filter { it !in keys }.forEach { add(Field(Field.Kind.KEY, it, it, required = true)) }
        val vars = e.vars.map { it.name }.toSet()
        e.vars.forEach { v -> add(Field(Field.Kind.VAR, v.name, v.label?.takeIf { it.isNotBlank() } ?: v.name, v.help?.takeIf { it.isNotBlank() }, required = v.required, default = v.default)) }
        missing?.vars.orEmpty().filter { it !in vars }.forEach { add(Field(Field.Kind.VAR, it, it, required = true)) }
        if (e.auth.kind == "oauth-app" || missing?.clientId == true) {
            add(Field(Field.Kind.CLIENT_ID, "clientId", tr("Client id"), required = true))
            add(Field(Field.Kind.CLIENT_SECRET, "clientSecret", tr("Client secret"), tr("Leave it empty when the app has none. It goes into your key store and never shows again.")))
        }
    }

    /** The fields a 400 named as missing (their ids). */
    fun missingIds(m: ConnectMissing): Set<String> =
        (m.keys.map { "${Field.Kind.KEY.name}:$it" } + m.vars.map { "${Field.Kind.VAR.name}:$it" } + if (m.clientId) listOf("${Field.Kind.CLIENT_ID.name}:clientId") else emptyList()).toSet()

    /** What a 400 said is still missing, as one line ("Still needed: TOKEN, Client id"). */
    fun stillNeeded(m: ConnectMissing): String =
        tr("Still needed: {what}", "what" to (m.keys + m.vars + if (m.clientId) listOf(tr("Client id")) else emptyList()).joinToString(", "))

    /** Required fields still empty (checked before sending; the server checks again). */
    fun empty(fields: List<Field>, values: Map<String, String>): Set<String> =
        fields.filter { it.required && values[it.id].isNullOrBlank() && it.default.isNullOrBlank() }.map { it.id }.toSet()

    /** What follows a Connect that worked. */
    sealed class Next {
        data class Done(val name: String) : Next()
        data class Open(val name: String, val url: String) : Next()
        data class Device(val name: String, val provider: String) : Next()
        data class Command(val name: String, val command: String) : Next()
        data class Failed(val name: String, val error: String) : Next()
    }

    fun next(a: ConnectAnswer): Next = when {
        a.next != "signin" -> Next.Done(a.name)
        !a.url.isNullOrBlank() -> Next.Open(a.name, a.url)
        !a.device.isNullOrBlank() -> Next.Device(a.name, a.device)
        !a.command.isNullOrBlank() -> Next.Command(a.name, a.command)
        else -> Next.Failed(a.name, a.error?.takeIf { it.isNotBlank() } ?: tr("The sign-in could not start."))
    }

    /** A pasted MCP server or manifest address (https only), or null. */
    fun address(text: String): String? = text.trim().takeIf { Regex("^https://[^\\s/]+\\S*$", RegexOption.IGNORE_CASE).matches(it) }

    /** The catalog entry of a pasted address: Connect takes it as its id; its source is `url`. */
    fun entryOf(address: String): CatalogEntry {
        val host = runCatching { java.net.URI(address).host }.getOrNull()?.removePrefix("www.").orEmpty()
        return CatalogEntry(id = address, name = host, title = host.ifEmpty { address }, about = address, publisher = dev.taskdesk.mobile.api.CatalogPublisher(domain = host.ifEmpty { null }), source = "url", category = "other")
    }

    /** The first letter of its title, for an icon that is missing or does not load. */
    fun letter(e: CatalogEntry): String = e.title.firstOrNull { it.isLetterOrDigit() }?.uppercase() ?: "?"

    /** Do it for me without a brief from the server (an entry its prompt route does not know yet): the same steps for
     *  every entry, from the manifest's fields. Sent to the agent, in English like every brief. */
    fun brief(e: CatalogEntry): String = buildString { // i18n-ignore: the agent's brief
        append("Connect the connector \"${e.title}\" for all my agents (catalog id `${e.id}`). ") // i18n-ignore: the agent's brief
        append("Run `taskdesk add ${e.id} --plan --json` to see what it needs, then `taskdesk add ${e.id}`. ") // i18n-ignore: the agent's brief
        if (e.auth.keys.isNotEmpty()) append("Get its keys (${e.auth.keys.joinToString { it.name }}) yourself in the server browser where you can, and pipe each into `taskdesk secret set <NAME> --stdin` without printing it. ") // i18n-ignore: the agent's brief
        if (e.vars.isNotEmpty()) append("It also needs ${e.vars.joinToString { it.name }} (`--var NAME=value`); ask me on a card for what you cannot find. ") // i18n-ignore: the agent's brief
        append("Then `taskdesk apply`, and the sign-in if it has one. Only a step only I can do goes on a card.") // i18n-ignore: the agent's brief
    }
}
