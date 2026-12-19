import SwiftUI

// Settings › Connectors › Connect a service on the phone (docs/connectors-catalog.md, "The Connectors page"; design
// option 2, "list with filters", its filters as chips): Featured tiles, a search over the whole catalog with its total
// and paging, filter chips for source, sign-in kind and category with their counts, the results grouped (connected,
// tested and from the publisher, then "Outside sources" in the warning colour), and an entry's detail sheet with the
// connect form built from its `auth` and `vars`. The page around it (Needs you, Connected) is LoginsView.

/// The catalog's state on the Connectors page: the search, the picked filters, the pages loaded so far.
@MainActor
final class CatalogModel: ObservableObject {
    enum Dim { case source, kind, category }

    @Published var query = ""
    @Published var source: Set<String> = []
    @Published var kind: Set<String> = []
    @Published var category: Set<String> = []
    /// The first page of the current search (its total, counts and state).
    @Published private(set) var answer: CatalogAnswer?
    @Published private(set) var entries: [CatalogEntry] = []
    /// The featured entries of the first page without a search (kept while the person searches).
    @Published private(set) var featured: [CatalogEntry] = []
    @Published private(set) var next: String?
    @Published private(set) var loading = false
    @Published private(set) var loadingMore = false
    @Published private(set) var error: String?
    /// The outside sources (community, relays, pasted addresses): never shown until the person asks with "Show N
    /// more"; then loaded on their own, with their own pages.
    @Published private(set) var outsideShown = false
    @Published private(set) var outside: [CatalogEntry] = []
    @Published private(set) var outsideNext: String?
    @Published private(set) var outsideLoading = false
    private var generation = 0

    /// The main results: everything but the outside sources.
    var main: [CatalogEntry] { entries.filter { !CatalogRules.isOutside($0.facet) } }
    /// How many outside entries wait behind "Show N more" (the facets' counts of the outside sources).
    var outsideCount: Int { CatalogRules.outsideCount(answer?.facets.source ?? [:], picked: source) }

    /// The current search as its first page's address: a new one loads again.
    var key: String { CatalogRules.query(q: query, source: source, kind: kind, category: category, cursor: nil) }
    var filtered: Bool { !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !source.isEmpty || !kind.isEmpty || !category.isEmpty }

    func load(_ api: API) async {
        generation += 1
        let gen = generation
        loading = true
        defer { if gen == generation { loading = false } }
        do {
            let a = try await api.connectorCatalog(key)
            guard gen == generation else { return }
            answer = a
            entries = a.entries
            next = a.next
            error = nil
            outsideShown = false
            outside = []
            outsideNext = nil
            if !a.featured.isEmpty { featured = a.featured }
        } catch {
            if gen == generation { self.error = error.localizedDescription }
        }
    }

    /// The next page, added below.
    func more(_ api: API) async {
        guard let cursor = next, !loadingMore else { return }
        let gen = generation
        loadingMore = true
        defer { loadingMore = false }
        do {
            let a = try await api.connectorCatalog(CatalogRules.query(q: query, source: source, kind: kind, category: category, cursor: cursor))
            guard gen == generation else { return }
            let have = Set(entries.map(\.id))
            entries += a.entries.filter { !have.contains($0.id) }
            next = a.next
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// "Show N more": the outside sources' first page (or the next one).
    func showOutside(_ api: API) async {
        guard !outsideLoading else { return }
        let keys = CatalogRules.outsideSources(answer?.facets.source ?? [:], picked: source)
        guard !keys.isEmpty else { return }
        let cursor = outsideShown ? outsideNext : nil
        if outsideShown && cursor == nil { return }
        let gen = generation
        outsideShown = true
        outsideLoading = true
        defer { outsideLoading = false }
        do {
            let a = try await api.connectorCatalog(CatalogRules.query(q: query, source: Set(keys), kind: kind, category: category, cursor: cursor))
            guard gen == generation else { return }
            let have = Set(outside.map(\.id))
            outside += a.entries.filter { CatalogRules.isOutside($0.facet) && !have.contains($0.id) }
            outsideNext = a.next
        } catch {
            self.error = error.localizedDescription
        }
    }

    func toggle(_ dim: Dim, _ value: String) {
        switch dim {
        case .source: source.formSymmetricDifference([value])
        case .kind: kind.formSymmetricDifference([value])
        case .category: category.formSymmetricDifference([value])
        }
    }

    func clear() {
        query = ""
        source = []
        kind = []
        category = []
    }

    /// An entry of what is loaded (the demo's shots open one by its id).
    func entry(_ id: String) -> CatalogEntry? { (entries + featured + outside).first { $0.id == id } }
}

/// What the detail sheet opens with: the entry, and what Connect said was missing (a pasted address).
struct CatalogOpen: Identifiable {
    var entry: CatalogEntry
    var missing: ConnectMissing? = nil
    var id: String { entry.id }
}

/// The catalog's sections inside the Connectors page's list.
struct CatalogSections: View {
    @EnvironmentObject var store: Store
    @ObservedObject var model: CatalogModel
    let open: (CatalogEntry) -> Void
    let paste: () -> Void

    var body: some View {
        Section {
            featuredRow.id("catalog")
            SearchField(text: $model.query, prompt: tr("Search connectors"))
                .listRowInsets(EdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12))
            filterRows
            if model.answer?.indexing == true {
                ShimmerText(tr("Reading the MCP Registry: more connectors show in a moment."), font: .footnote)
            }
            if let w = model.answer?.warning { Text(w).font(.footnote).foregroundStyle(Palette.warn) }
            if let e = model.error { Text(e).font(.footnote).foregroundStyle(Palette.danger) }
            Button(action: paste) {
                Label(tr("Paste an address or a manifest"), systemImage: "link.badge.plus").foregroundStyle(Palette.ink)
            }
        } header: {
            Text(tr(SettingsTree.Connectors.connectService))
        } footer: {
            if let a = model.answer {
                Text(model.filtered ? tr("{count} found", ["count": a.total.formatted()]) : tr("{count} connectors", ["count": a.total.formatted()]))
            }
        }
        results
    }

    // MARK: Featured

    @ViewBuilder private var featuredRow: some View {
        if !model.featured.isEmpty || model.answer == nil {
            VStack(alignment: .leading, spacing: 8) {
                Text(tr("Featured")).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .top, spacing: 12) {
                        if model.featured.isEmpty {
                            ForEach(0..<5, id: \.self) { _ in
                                VStack(spacing: 6) {
                                    Skeleton(width: 46, height: 46, radius: 11)
                                    Skeleton(width: 40, height: 9, radius: 3)
                                }
                                .frame(width: 64)
                            }
                        } else {
                            ForEach(model.featured) { e in
                                Button { open(e) } label: {
                                    VStack(spacing: 6) {
                                        ConnectorIcon(path: e.icon, title: e.title, side: 46)
                                            .overlay(alignment: .bottomTrailing) {
                                                if e.isConnected {
                                                    Image(systemName: "checkmark.circle.fill").font(.footnote).foregroundStyle(Palette.live)
                                                        .background(Circle().fill(Palette.surface)).offset(x: 4, y: 4)
                                                }
                                            }
                                        Text(e.title).font(.caption2).foregroundStyle(Palette.ink).lineLimit(1)
                                    }
                                    .frame(width: 64)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(PressableStyle())
                                .accessibilityLabel(e.isConnected ? "\(e.title), \(tr("Connected"))" : e.title)
                            }
                        }
                    }
                    .padding(.vertical, 2)
                }
            }
            .listRowInsets(EdgeInsets(top: 10, leading: 12, bottom: 8, trailing: 0))
        }
    }

    // MARK: Filters

    @ViewBuilder private var filterRows: some View {
        if let f = model.answer?.facets {
            chipRow(tr("Source##catalog"), CatalogRules.chips(f.source, order: CatalogRules.sources, picked: model.source), picked: model.source,
                    label: { tr(CatalogRules.sourceLabel($0)) }) { model.toggle(.source, $0) }
            chipRow(tr("Sign-in"), CatalogRules.chips(f.kind, order: CatalogRules.kinds, picked: model.kind), picked: model.kind,
                    label: { tr(CatalogRules.kindChipLabel($0)) }) { model.toggle(.kind, $0) }
            chipRow(tr("Category"), CatalogRules.chips(f.category, order: CatalogRules.categories, picked: model.category), picked: model.category,
                    label: { tr(CatalogRules.categoryLabel($0)) }) { model.toggle(.category, $0) }
        } else {
            HStack(spacing: 6) {
                ForEach(0..<4, id: \.self) { i in Skeleton(width: i == 0 ? 44 : 76, height: 28, radius: 14) }
            }
        }
    }

    private func chipRow(_ title: String, _ chips: [CatalogRules.Chip], picked: Set<String>, label: @escaping (String) -> String,
                         toggle: @escaping (String) -> Void) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                Text(title).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                ForEach(chips) { c in
                    Chip(on: picked.contains(c.value), size: .sm, action: {
                        Haptics.selection()
                        toggle(c.value)
                    }) {
                        ChipText(text: label(c.value), lead: CatalogRules.outside.contains(c.value) ? .icon("exclamationmark.triangle") : nil,
                                 count: c.count, on: picked.contains(c.value))
                    }
                }
            }
            .padding(.vertical, 1)
        }
        .listRowInsets(EdgeInsets(top: 4, leading: 12, bottom: 4, trailing: 0))
    }

    // MARK: Results

    @ViewBuilder private var results: some View {
        if model.loading || (model.answer == nil && model.error == nil) {
            Section { SkeletonRows(count: 5, leading: .icon, trailing: .chevron) }
        } else if model.answer != nil && model.main.isEmpty && model.outsideCount == 0 {
            Section {
                if model.query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    VStack(spacing: 10) {
                        Text(tr("No connectors with these filters.")).font(.subheadline).foregroundStyle(Palette.inkMuted)
                        Button(tr("Clear filters")) { model.clear() }.buttonStyle(.bordered).controlSize(.small)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                } else {
                    SearchEmptyView(query: model.query, things: tr("connectors")) { model.clear() }
                }
            }
        } else {
            ForEach(CatalogRules.grouped(model.main)) { g in
                Section {
                    ForEach(g.entries) { e in
                        Button { open(e) } label: { CatalogRow(entry: e) }
                    }
                } header: {
                    Text(tr(CatalogRules.groupTitle(g.group)))
                }
            }
            if model.next != nil, let api = store.api {
                Section {
                    Button { Task { await model.more(api) } } label: {
                        Text(tr("Show more")).foregroundStyle(Palette.ink).frame(maxWidth: .infinity)
                    }
                    .busy(model.loadingMore)
                }
            }
            outsideSection
        }
    }

    /// Outside sources: below the main results, behind "Show N more"; nothing of them shows before that tap.
    @ViewBuilder private var outsideSection: some View {
        if model.outsideCount > 0, let api = store.api {
            Section {
                if model.outsideShown {
                    ForEach(model.outside) { e in
                        Button { open(e) } label: { CatalogRow(entry: e) }
                    }
                    if model.outsideLoading {
                        SkeletonRows(count: 3, leading: .icon, trailing: .chevron)
                    } else if model.outsideNext != nil {
                        Button { Task { await model.showOutside(api) } } label: {
                            Text(tr("Show more")).foregroundStyle(Palette.ink).frame(maxWidth: .infinity)
                        }
                    }
                } else {
                    Button { Task { await model.showOutside(api) } } label: {
                        Text(tr("Show {count} more", ["count": model.outsideCount.formatted()])).foregroundStyle(Palette.warn).frame(maxWidth: .infinity)
                    }
                }
            } header: {
                Label(tr("Outside sources"), systemImage: "exclamationmark.triangle").foregroundStyle(Palette.warn)
            } footer: {
                Text(tr("Not from the publisher, not tested by Dreamshift. Each one says so before it connects.")).foregroundStyle(Palette.warn)
            }
        }
    }
}

/// One result: icon, title with its source badge, then publisher, sign-in kind and tool count; Connected or a chevron.
struct CatalogRow: View {
    let entry: CatalogEntry

    var body: some View {
        HStack(spacing: 10) {
            ConnectorIcon(path: entry.icon, title: entry.title, side: 30)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(entry.title).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                    Badge(tr(CatalogRules.sourceLabel(entry.facet)), tone: CatalogRules.sourceTone(entry.facet), size: .sm)
                }
                Text(meta).font(.caption).foregroundStyle(Palette.inkMuted).lineLimit(1)
            }
            Spacer(minLength: 4)
            if entry.isConnected {
                Badge(tr("Connected"), tone: .ok, size: .sm)
            } else {
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
            }
        }
        .contentShape(Rectangle())
    }

    private var meta: String {
        var parts: [String] = []
        if let p = entry.publisher?.name ?? entry.publisher?.domain, !p.isEmpty { parts.append(p) }
        parts.append(tr(CatalogRules.kindLabel(entry.auth.kind)))
        if let n = entry.tools { parts.append(n == 1 ? tr("1 tool") : tr("{count} tools", ["count": "\(n)"])) }
        return parts.joined(separator: " · ")
    }
}

/// An entry's detail sheet: who publishes it, where it comes from and runs, how it signs in, its tools and the note or
/// warning of its source; below, the connect form built only from its `auth` and `vars`, its level, and the two
/// buttons: Connect (POST /api/connectors/connect; what is missing comes back into the form) and Do it for me.
struct CatalogEntrySheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let open: CatalogOpen
    /// "Asks you" exists here (a shared server).
    var asksYou: Bool
    let connected: (CatalogEntry, ConnectResult) -> Void
    let doItForMe: (CatalogEntry) -> Void

    @State private var keys: [String: String] = [:]
    @State private var vars: [String: String] = [:]
    @State private var account = ""
    @State private var email = ""
    @State private var clientId = ""
    @State private var clientSecret = ""
    @State private var level = "free"
    @State private var missing: ConnectMissing?
    @State private var error: String?
    @State private var busy = false
    @State private var redirect: String?
    @State private var copied = false
    @State private var ready = false

    private var entry: CatalogEntry { open.entry }
    private var kind: String { entry.auth.kind }
    private var needs: ConnectMissing.Names { missing?.missing ?? .init() }
    /// The key fields: the entry's keys, then any key Connect said is missing that the entry did not name.
    private var keyFields: [CatalogEntry.Key] {
        entry.auth.keys + needs.keys.filter { k in !entry.auth.keys.contains { $0.name == k } }.map { .init(name: $0, label: nil, help: nil, url: nil) }
    }
    private var varFields: [CatalogEntry.Var] {
        entry.vars + needs.vars.filter { v in !entry.vars.contains { $0.name == v } }.map { .init(name: $0, label: nil, help: nil, required: true, default: nil) }
    }
    private var hasFields: Bool { !keyFields.isEmpty || !varFields.isEmpty || entry.accounts || kind == "account" || kind == "oauth-app" }

    var body: some View {
        NavigationStack {
            Form {
                headSection
                aboutSection
                trustSection
                if let missing {
                    Section { Text(missing.error).font(.subheadline).foregroundStyle(Palette.danger) }
                }
                if let error {
                    Section { Text(error).font(.subheadline).foregroundStyle(Palette.danger) }
                }
                formSection
                levelSection
                buttonsSection
            }
            .navigationTitle(entry.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Close")) { dismiss() } }
            }
            .task {
                guard !ready else { return }
                ready = true
                missing = open.missing
                level = CatalogRules.defaultLevel(entry, asksYou: asksYou)
                for v in entry.vars { if let d = v.default, !d.isEmpty { vars[v.name] = d } }
                if kind == "oauth-app", let api = store.api { redirect = await api.loginRedirect(entry.name) }
            }
        }
        .presentationDetents([.large])
    }

    // MARK: Detail

    private var headSection: some View {
        Section {
            HStack(alignment: .top, spacing: 12) {
                ConnectorIcon(path: entry.icon, title: entry.title, side: 48)
                VStack(alignment: .leading, spacing: 5) {
                    Text(entry.title).font(.headline).foregroundStyle(Palette.ink)
                    if !entry.about.isEmpty { Text(entry.about).font(.subheadline).foregroundStyle(Palette.inkMuted) }
                    HStack(spacing: 6) {
                        Badge(tr(CatalogRules.sourceLabel(entry.facet)), tone: CatalogRules.sourceTone(entry.facet), size: .sm)
                        if entry.isConnected { Badge(tr("Connected"), tone: .ok, size: .sm) }
                    }
                }
            }
            .padding(.vertical, 4)
        }
    }

    private var aboutSection: some View {
        Section {
            LabeledContent(tr("Publisher"), value: publisherText)
            LabeledContent(tr("Source##catalog"), value: sourceText)
            LabeledContent(tr("Where it runs"), value: CatalogRules.whereItRuns(entry) ?? tr("Not stated"))
            LabeledContent(tr("Sign-in"), value: tr(CatalogRules.kindLabel(kind)))
            LabeledContent(tr("Tools"), value: entry.tools.map { "\($0)" } ?? tr("Not stated"))
            LabeledContent(tr("Category"), value: tr(CatalogRules.categoryLabel(entry.category)))
            if !entry.connected.isEmpty {
                LabeledContent(tr("Connected as"), value: entry.connected.joined(separator: ", "))
            }
        } footer: {
            if let note = entry.note, !note.isEmpty { Text(note) }
        }
    }

    private var publisherText: String {
        let name = entry.publisher?.name ?? "", domain = entry.publisher?.domain ?? ""
        if !name.isEmpty && !domain.isEmpty && name != domain { return "\(name) · \(domain)" }
        return !name.isEmpty ? name : !domain.isEmpty ? domain : tr("Not stated")
    }

    private var sourceText: String {
        let from: String
        switch entry.facet {
        case "dreamshift": from = tr("Dreamshift's own list")
        case "team": from = tr("Your team")
        case "url": from = tr("An address you gave")
        default: from = tr("MCP Registry")
        }
        return "\(tr(CatalogRules.sourceLabel(entry.facet))) · \(from)"
    }

    /// The note or warning of the entry's source (docs/connectors-catalog.md, "Sources and trust").
    @ViewBuilder private var trustSection: some View {
        switch entry.facet {
        case "vendor":
            Section {
                Notice(tone: .info) {
                    Text(tr("From the publisher ({domain}). Not tested by Dreamshift.", ["domain": entry.publisher?.domain ?? entry.publisher?.name ?? "?"]))
                }
            }
            .listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
        case "community", "proxy", "url":
            Section {
                Notice(tone: .warn) {
                    VStack(alignment: .leading, spacing: 4) {
                        Label(tr("Not tested by Dreamshift"), systemImage: "exclamationmark.triangle").font(.footnote.weight(.semibold))
                        Text(warning)
                        if asksYou { Text(tr("“Asks you” is picked for it: every chat asks you first.")) }
                    }
                }
            }
            .listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
        default:
            EmptyView()
        }
    }

    private var warning: String {
        switch entry.facet {
        case "proxy": return tr("A relay: what your agents send to it goes through a third party's servers.")
        case "url": return tr("An address you gave: Dreamshift knows nothing about it. Connect it only when you trust it.")
        default: return tr("Not from the service's publisher: anyone can publish to the MCP Registry. Connect it only when you trust who made it.")
        }
    }

    // MARK: Form

    @ViewBuilder private var formSection: some View {
        Section {
            if !hasFields {
                Text(tr(CatalogRules.kindExplain(kind))).font(.subheadline).foregroundStyle(Palette.inkMuted)
            }
            if kind == "account" {
                field(missing: false) {
                    TextField(tr("Account address"), text: $email)
                        .keyboardType(.emailAddress).textContentType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                }
            }
            if entry.accounts {
                field(missing: false, help: tr("A short name for this account, like work. Lower-case letters, digits and dashes.")) {
                    TextField(tr("Account name"), text: $account)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                }
            }
            if kind == "oauth-app" {
                if let redirect, !redirect.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(tr("Redirect address for the app")).font(.caption).foregroundStyle(Palette.inkMuted)
                        HStack(spacing: 8) {
                            Text(redirect).font(.footnote.monospaced()).textSelection(.enabled).lineLimit(2)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Button {
                                UIPasteboard.general.string = redirect
                                copied = true
                            } label: { Label(copied ? tr("Copied") : tr("Copy"), systemImage: copied ? "checkmark" : "doc.on.doc") }
                                .buttonStyle(.borderless).font(.caption)
                        }
                    }
                }
                field(missing: needs.clientId == true) {
                    TextField(tr("Client ID"), text: $clientId).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                field(missing: false, help: tr("Leave it empty when the app has none.")) {
                    SecureField(tr("Client secret"), text: $clientSecret).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
            }
            ForEach(keyFields, id: \.name) { k in
                field(missing: needs.keys.contains(k.name), help: k.help, link: CatalogRules.helpLink(k.url)) {
                    SecureField(k.label ?? k.name, text: Binding(get: { keys[k.name] ?? "" }, set: { keys[k.name] = $0 }))
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                }
            }
            ForEach(varFields, id: \.name) { v in
                field(missing: needs.vars.contains(v.name), help: v.help) {
                    TextField(v.required == false ? tr("{name} (optional)", ["name": v.label ?? v.name]) : (v.label ?? v.name),
                              text: Binding(get: { vars[v.name] ?? "" }, set: { vars[v.name] = $0 }))
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                }
            }
        } header: {
            Text(tr("Connect"))
        } footer: {
            if hasFields { Text(tr(CatalogRules.kindExplain(kind))) }
        }
    }

    /// One field with its help line, its link (the key page) and a red "Needed" when Connect said it is missing.
    private func field<F: View>(missing: Bool, help: String? = nil, link: URL? = nil, @ViewBuilder _ content: () -> F) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            content()
            if missing { Text(tr("Needed")).font(.caption.weight(.semibold)).foregroundStyle(Palette.danger) }
            if let help, !help.isEmpty { Text(help).font(.caption).foregroundStyle(Palette.inkMuted) }
            if let link {
                Link(destination: link) {
                    Label(tr("Open the key page"), systemImage: "arrow.up.right.square").font(.caption.weight(.medium))
                }
            }
        }
        .padding(.vertical, 2)
    }

    private var levelSection: some View {
        Section {
            Picker(tr("Level"), selection: $level) {
                ForEach(ConnectorLevels.order.filter { $0 != "approval" || asksYou }, id: \.self) { l in
                    Text(tr(ConnectorLevels.text(l))).tag(l)
                }
            }
        } footer: {
            Text(tr(ConnectorLevels.tip(level)))
        }
    }

    private var buttonsSection: some View {
        Section {
            VStack(spacing: 10) {
                Button { Task { await connect() } } label: {
                    Text(tr("Connect")).frame(maxWidth: .infinity)
                }
                .buttonStyle(InkButtonStyle(large: true))
                .busy(busy)
                Button { doItForMe(entry) } label: {
                    Text(tr("Do it for me")).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).frame(maxWidth: .infinity).frame(minHeight: 44)
                }
                .buttonStyle(PressableStyle())
                .disabled(busy)
            }
        } footer: {
            Text(tr("Do it for me: a chat connects it with you, step by step."))
        }
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
    }

    // MARK: Connect

    private func connect() async {
        guard let api = store.api, !busy else { return }
        busy = true
        defer { busy = false }
        error = nil
        var body: [String: Any] = ["id": entry.id, "app": true, "level": level]
        let k = keys.filter { !$0.value.isEmpty }
        if !k.isEmpty { body["keys"] = k }
        let v = vars.mapValues { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.value.isEmpty }
        if !v.isEmpty { body["vars"] = v }
        let a = account.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !a.isEmpty { body["account"] = a }
        let mail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        if !mail.isEmpty { body["email"] = mail }
        let id = clientId.trimmingCharacters(in: .whitespacesAndNewlines)
        if !id.isEmpty { body["clientId"] = id }
        if !clientSecret.isEmpty { body["clientSecret"] = clientSecret }
        do {
            switch try await api.connectCatalog(body) {
            case .added(let r):
                Haptics.decide()
                keys = [:]
                clientSecret = ""
                connected(entry, r)
            case .needs(let m):
                Haptics.error()
                missing = m
            }
        } catch {
            Haptics.error()
            self.error = error.localizedDescription
        }
    }
}
