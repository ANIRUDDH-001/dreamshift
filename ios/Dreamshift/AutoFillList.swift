import SwiftUI

/// What the AutoFill sheet was asked for (DreamshiftAutoFill's CredentialProviderViewController).
enum AutoFillMode { case password, passkey, code, text, configure }

/// One login of the AutoFill list: its vault, the item, the username as known without opening anything and how well
/// it fits the site.
struct AutoFillRow: Identifiable {
    var vault: PwVault
    var item: PwItem
    var user: String?
    var score: Int
    var id: String { "\(vault.slug)/\(item.id)" }
    var title: String { PwShared.displayTitle(item) }
}

/// The list the AutoFill sheet shows (docs/passwords.md "On the phone", 1Password's layout): "Suggestions for <site>"
/// (at most 20, ranked: exact host → favorite → last used here → last used → title), then "All logins", or "Found"
/// for a search. Each row: line 1 the title (`displayTitle`, "accounts.google.com" reads "Google") and a star for a
/// favorite; line 2 the username in the primary colour; line 3 the site (`siteLabel`) · the vault · "2FA" / "Passkey".
/// In code mode only logins with a code, and the live code with its ring where it is open (`codes`) instead of the
/// badges. Shared by the extension and the app's demo (`-demoAutofill`, scripts/ios-shots.sh); it opens nothing itself.
struct AutoFillList: View {
    let page: PwPage?
    let sites: [String]
    let mode: AutoFillMode
    /// "vault/item" → the live code's spec, for the logins whose code is open (the extension: the login of this
    /// sign-in's unlock, PwShared.grant; the demo: every sample).
    var codes: [String: PwTotp.Spec] = [:]
    var error: String? = nil
    var busy = false
    let pick: (AutoFillRow) -> Void

    private let rows: [AutoFillRow]
    /// Sites ("google.com" + username) that have a passkey, for the "Passkey" badge on a login of the same account.
    private let passkeyAccounts: Set<String>
    private let used: [String: Double]
    private let usedSites: [String: Double]
    @State private var query = ""

    init(page: PwPage?, sites: [String], mode: AutoFillMode, users: [String: String], used: [String: Double], usedSites: [String: Double], codes: [String: PwTotp.Spec] = [:], error: String? = nil, busy: Bool = false, pick: @escaping (AutoFillRow) -> Void) {
        self.page = page
        self.sites = sites
        self.mode = mode
        self.codes = codes
        self.error = error
        self.busy = busy
        self.pick = pick
        self.used = used
        self.usedSites = usedSites
        var rows: [AutoFillRow] = []
        var pk = Set<String>()
        for v in page?.vaults ?? [] {
            for it in v.items where !it.archived {
                let user = PwShared.knownUser(it, vault: v.slug, users: users)
                if it.kind == "passkey", let u = user { pk.insert("\(PwShared.siteLabel(it))|\(u.lowercased())") }
                let fits: Bool
                switch mode {
                case .password: fits = it.kind == "login" && it.fields["password"] != nil
                case .passkey: fits = (it.kind == "login" && it.fields["password"] != nil) || (it.kind == "passkey" && sites.first.map { s in it.hosts.contains { $0.lowercased() == s.lowercased() } } == true)
                case .code: fits = it.kind == "login" && it.fields["otp"] != nil
                case .text: fits = it.kind == "login"
                case .configure: fits = true
                }
                if fits { rows.append(AutoFillRow(vault: v, item: it, user: user, score: PwShared.score(it, sites: sites))) }
            }
        }
        self.rows = rows
        passkeyAccounts = pk
    }

    private var primarySite: String? { sites.first.map { PwShared.hostOf($0) }.flatMap { $0.isEmpty ? nil : $0 } }

    var body: some View {
        List {
            if let error { Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red) } }
            if mode == .configure {
                Section { Text(tr("Dreamshift fills your passwords and verification codes. Open Dreamshift › Settings › Passwords and keys › Your vaults once with Face ID so iOS knows your logins.")) }
            } else if page == nil {
                Section { Text(tr("Open Dreamshift › Settings › Passwords and keys › Your vaults once, then try again.")).foregroundStyle(.secondary) }
            } else if rows.isEmpty {
                Section { Text(mode == .code ? tr("No login in your vaults has a one-time code yet. Add one in Dreamshift › Settings › Passwords and keys › Your vaults.") : tr("No logins on this phone yet. Open Dreamshift › Settings › Passwords and keys › Your vaults once.")).foregroundStyle(.secondary) }
            } else {
                let fit = Array(rows.filter { $0.score > 0 }.sorted(by: inOrder).prefix(20))
                let fitIds = Set(fit.map(\.id))
                if query.isEmpty {
                    if !fit.isEmpty {
                        Section {
                            ForEach(fit) { row($0) }
                        } header: {
                            if let site = primarySite { Text(tr("Suggestions for {site}", ["site": PwShared.siteKey(site)])) } else { Text(tr("Suggested")) }
                        }
                    } else if let site = primarySite {
                        Section {
                            Text(tr("No saved login for {site}. Search all logins below.", ["site": site]))
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                let base = query.isEmpty ? rows.filter { !fitIds.contains($0.id) } : rows
                let shown = base.filter { r in
                    query.isEmpty || SearchMatch.matches([r.title, r.item.title, r.user, r.vault.name] + r.item.hosts.map { $0 as String? }, query)
                }
                if !shown.isEmpty {
                    Section(query.isEmpty ? tr("All logins") : tr("Found")) {
                        ForEach(shown.sorted(by: inOrder)) { row($0) }
                    }
                } else if !query.isEmpty {
                    Section { Text(tr("No matching logins.")).foregroundStyle(.secondary) }
                }
            }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always))
    }

    private func row(_ r: AutoFillRow) -> some View {
        Button { pick(r) } label: {
            AutoFillRowView(row: r, mode: mode, code: codes[r.id], passkey: hasPasskey(r))
        }
        .disabled(busy)
    }

    private func hasPasskey(_ r: AutoFillRow) -> Bool {
        if r.item.kind == "passkey" { return true }
        guard let u = r.user else { return false }
        return passkeyAccounts.contains("\(PwShared.siteLabel(r.item))|\(u.lowercased())")
    }

    /// 1Password ranking: passkeys first in passkey mode → score → favorite → last used on this site → last used →
    /// title A→Z → username A→Z (PwMatch.isOrderedBefore, the shared cases).
    private func inOrder(_ a: AutoFillRow, _ b: AutoFillRow) -> Bool {
        if mode == .passkey && (a.item.kind == "passkey") != (b.item.kind == "passkey") {
            return a.item.kind == "passkey"
        }
        let sk = primarySite
        let siteA = sk.flatMap { usedSites["\(a.id)@\($0)"] } ?? 0
        let siteB = sk.flatMap { usedSites["\(b.id)@\($0)"] } ?? 0
        let usedA = max(a.item.lastUsedAt ?? 0, used[a.id] ?? 0)
        let usedB = max(b.item.lastUsedAt ?? 0, used[b.id] ?? 0)
        return PwMatch.isOrderedBefore(
            scoreA: a.score, favA: a.item.favorite == true, siteA: siteA, usedA: usedA, titleA: a.title, userA: a.user ?? "",
            scoreB: b.score, favB: b.item.favorite == true, siteB: siteB, usedB: usedB, titleB: b.title, userB: b.user ?? ""
        )
    }
}

/// One row of the AutoFill list (see AutoFillList).
struct AutoFillRowView: View {
    let row: AutoFillRow
    let mode: AutoFillMode
    let code: PwTotp.Spec?
    let passkey: Bool
    @ScaledMetric(relativeTo: .body) private var tile: CGFloat = 34

    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(Color.accentColor.opacity(0.14))
                    .frame(width: tile, height: tile)
                if row.item.kind == "passkey" {
                    Image(systemName: "person.badge.key.fill").font(.subheadline.weight(.semibold)).foregroundStyle(Color.accentColor)
                } else {
                    Text(String(row.title.prefix(1)).uppercased())
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.accentColor)
                }
            }
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Text(row.title).font(.body.weight(.semibold)).foregroundStyle(.primary).lineLimit(1)
                    if row.item.favorite == true {
                        Image(systemName: "star.fill").font(.caption2).foregroundStyle(.orange).accessibilityLabel(tr("Favorite"))
                    }
                }
                if let user = row.user {
                    Text(user).font(.subheadline).foregroundStyle(.primary).lineLimit(1).truncationMode(.middle)
                }
                let meta = place
                if !meta.isEmpty { Text(meta).font(.caption).foregroundStyle(.tertiary).lineLimit(1) }
            }
            if mode == .code {
                Spacer(minLength: 8)
                if let code { AutoFillCode(spec: code) } else {
                    Text("••• •••").font(.callout.monospaced()).foregroundStyle(.secondary).accessibilityHidden(true)
                }
            }
        }
        .contentShape(Rectangle())
    }

    /// Line 3: the site · the vault (always, also with one vault) · "2FA" / "Passkey" (not in code mode: the code is there).
    private var place: String {
        var parts: [String] = []
        let site = PwShared.siteLabel(row.item)
        if !site.isEmpty { parts.append(site) }
        parts.append(row.vault.name)
        if mode != .code {
            if row.item.kind == "login" && row.item.fields["otp"] != nil { parts.append("2FA") }
            if passkey { parts.append(tr("Passkey")) }
        }
        return parts.joined(separator: " · ")
    }
}

/// The live one-time code of a row in code mode, with a ring for the seconds left (red in the last five).
struct AutoFillCode: View {
    let spec: PwTotp.Spec
    @ScaledMetric(relativeTo: .callout) private var ring: CGFloat = 16

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { t in
            let code = PwTotp.code(spec, at: t.date)
            let left = spec.period - Int(t.date.timeIntervalSince1970) % spec.period
            HStack(spacing: 6) {
                Text(Self.spaced(code)).font(.callout.monospaced().weight(.semibold)).foregroundStyle(.primary)
                ZStack {
                    Circle().stroke(Color.secondary.opacity(0.25), lineWidth: 2)
                    Circle()
                        .trim(from: 0, to: CGFloat(left) / CGFloat(max(spec.period, 1)))
                        .stroke(left <= 5 ? Color.red : Color.accentColor, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                }
                .frame(width: ring, height: ring)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(tr("One-time code {code}, {n} seconds left", ["code": code, "n": left]))
        }
    }

    static func spaced(_ c: String) -> String { let h = (c.count + 1) / 2; return "\(c.prefix(h)) \(c.dropFirst(h))" }
}
