import SwiftUI
import UIKit

/// Rounded-square 1Password-style item icon (category glyph or initial letter).
struct PwItemAvatar: View {
    let item: PwItem
    var size: CGFloat = 34

    private var tint: Color {
        switch item.kind {
        case "card": return .indigo
        case "passkey": return .teal
        case "note": return .orange
        default: return .accentColor
        }
    }

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
                .fill(tint.opacity(0.14))
                .frame(width: size, height: size)
            switch item.kind {
            case "card":
                Image(systemName: "creditcard.fill").font(.system(size: size * 0.44, weight: .semibold)).foregroundStyle(tint)
            case "passkey":
                Image(systemName: "person.badge.key.fill").font(.system(size: size * 0.44, weight: .semibold)).foregroundStyle(tint)
            case "note":
                Image(systemName: "doc.text.fill").font(.system(size: size * 0.44, weight: .semibold)).foregroundStyle(tint)
            default:
                Text(String(item.title.prefix(1)).uppercased())
                    .font(.system(size: size * 0.46, weight: .semibold))
                    .foregroundStyle(tint)
            }
        }
    }
}

/// Circular 30-second countdown ring for one-time codes (1Password style; turns red at <= 5s).
struct PwOtpRing: View {
    let left: Int
    var period: Int = 30
    var size: CGFloat = 24

    private var progress: Double { max(0, min(1, Double(left) / Double(max(1, period)))) }
    private var color: Color { left <= 5 ? .red : .accentColor }

    var body: some View {
        ZStack {
            Circle().stroke(Color.secondary.opacity(0.2), lineWidth: 2.6)
            Circle()
                .trim(from: 0, to: progress)
                .stroke(color, style: StrokeStyle(lineWidth: 2.6, lineCap: .round))
                .rotationEffect(.degrees(-90))
            Text("\(left)")
                .font(.system(size: size * 0.36, weight: .semibold, design: .rounded))
                .foregroundStyle(color)
        }
        .frame(width: size, height: size)
    }
}

/// Syntax-colored password text (digits blue, symbols red, letters primary — 1Password style).
struct PwColoredPassword: View {
    let text: String

    var body: some View {
        text.reduce(Text("")) { acc, ch in
            if ch.isNumber { return acc + Text(String(ch)).foregroundColor(.blue) }
            if !ch.isLetter && !ch.isWhitespace { return acc + Text(String(ch)).foregroundColor(.red) }
            return acc + Text(String(ch)).foregroundColor(.primary)
        }
        .font(.body.monospaced())
    }
}

/// 1Password-style Read View for a saved item: tap any field to copy (haptic + toast + 90s expiry for secrets),
/// Reveal with colored digits/symbols, live OTP countdown ring (seed hidden), all websites, and a separate Edit mode.
struct PwItemDetailView: View {
    @EnvironmentObject var store: Store
    @ObservedObject var s: PwSession
    let vaultSlug: String
    let itemId: String
    /// `-demoPwReveal 1`: the screenshots of the revealed password (scripts/ios-shots.sh, the demo only sets it).
    @State private var revealed = UserDefaults.standard.bool(forKey: "demoPwReveal")
    @State private var editing = false
    @State private var toast: String?

    private var vault: PwVault? { s.page?.vaults.first { $0.slug == vaultSlug } }
    private var item: PwItem? { vault?.items.first { $0.id == itemId } }
    private var canRead: Bool { s.opened[vaultSlug] != nil }

    var body: some View {
        ZStack(alignment: .bottom) {
            if let v = vault, let it = item {
                List {
                    Section {
                        HStack(spacing: 12) {
                            PwItemAvatar(item: it, size: 46)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(it.title).font(.headline)
                                Text(v.name).font(.subheadline).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button {
                                Task { await s.setFavorite(store.api, vault: v, item: it, favorite: !(it.favorite == true)) }
                            } label: {
                                Image(systemName: it.favorite == true ? "star.fill" : "star")
                                    .foregroundStyle(it.favorite == true ? .orange : .secondary)
                                    .font(.title3)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(it.favorite == true ? tr("Remove from favorites") : tr("Add to favorites"))
                        }
                        .padding(.vertical, 4)
                    }

                    if !canRead && !it.fields.isEmpty {
                        Section {
                            Button { Task { await s.unlock() } } label: {
                                Label(tr("Open with {biometry}", ["biometry": Biometry.name]), systemImage: Biometry.name == "Touch ID" ? "touchid" : "faceid")
                            }
                        }
                    }

                    if it.kind == "login" {
                        loginFields(v, it)
                    } else if it.kind == "card" {
                        cardFields(v, it)
                    } else if it.kind == "passkey" {
                        passkeyFields(v, it)
                    }

                    if canRead, let notes = s.value(v, it, "notes"), !notes.isEmpty {
                        Section(tr("Notes")) {
                            Button { copy(notes, label: tr("Notes copied"), sensitive: false) } label: {
                                Text(notes).foregroundStyle(.primary).frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }

                    if !it.urls.isEmpty {
                        Section(tr("Websites")) {
                            ForEach(it.urls, id: \.self) { u in
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(u.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: ""))
                                            .font(.subheadline)
                                            .foregroundStyle(Color.accentColor)
                                            .lineLimit(1)
                                            .truncationMode(.middle)
                                        let rule = it.urlRules?[u] ?? "anywhere"
                                        Text(rule == "exact" ? tr("Only exact host") : rule == "never" ? tr("Never fill") : tr("Anywhere on this site"))
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    if let url = URL(string: u.contains("://") ? u : "https://\(u)"), !u.lowercased().hasPrefix("androidapp://") {
                                        Link(tr("Open"), destination: url).font(.subheadline.weight(.medium))
                                    }
                                }
                            }
                        }
                    }

                    if let f = it.folder, !f.isEmpty {
                        Section { LabeledContent(tr("Folder"), value: f) }
                    }

                    // AutoFill in Chrome on the computer: this login only fills (ChromeAutofill.swift).
                    if it.kind == "login", !it.archived, store.pairing?.isDemo != true {
                        NoAutoSignInSection(itemId: it.id)
                    }
                }
                .sheet(isPresented: $editing) {
                    PwItemEditor(s: s, vault: v, item: it).environmentObject(store)
                }
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(tr("Edit")) { editing = true }
                    }
                }
            } else {
                List { SkeletonRows(count: 4) }
            }

            if let toast {
                Text(toast)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 9)
                    .background(Capsule().fill(Color.black.opacity(0.84)))
                    .padding(.bottom, 18)
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { s.appeared() }
        .onDisappear { s.disappeared() }
    }

    @ViewBuilder
    private func loginFields(_ v: PwVault, _ it: PwItem) -> some View {
        Section {
            if let user = s.user(v, it), !user.isEmpty {
                Button { copy(user, label: tr("Username copied"), sensitive: false) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tr("Username")).font(.caption).foregroundStyle(.secondary)
                        Text(user).foregroundStyle(.primary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if it.fields["password"] != nil {
                let pw = canRead ? s.value(v, it, "password") : nil
                HStack {
                    Button {
                        if let pw { copy(pw, label: tr("Password copied"), sensitive: true) }
                        else { Task { await s.unlock() } }
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(tr("Password")).font(.caption).foregroundStyle(.secondary)
                            if let pw, revealed {
                                PwColoredPassword(text: pw)
                            } else {
                                Text("••••••••••••").font(.body.monospaced()).foregroundStyle(.primary)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    if pw != nil {
                        Button(revealed ? tr("Hide") : tr("Reveal")) { revealed.toggle() }
                            .font(.subheadline.weight(.medium))
                            .buttonStyle(.borderless)
                    }
                }
            }
            if it.fields["otp"] != nil {
                if canRead, let raw = s.value(v, it, "otp"), let spec = try? PwTotp.spec(raw) {
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        let code = (try? PwTotp.code(raw, at: ctx.date)) ?? ""
                        let left = PwTotp.secondsLeft(raw, at: ctx.date)
                        let grouped = code.count == 6 ? "\(code.prefix(3)) \(code.suffix(3))" : code
                        Button { copy(code, label: tr("One-time code copied"), sensitive: true) } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(tr("One-time password")).font(.caption).foregroundStyle(.secondary)
                                    Text(grouped)
                                        .font(.title2.weight(.bold).monospacedDigit())
                                        .foregroundStyle(left <= 5 ? .red : .accentColor)
                                }
                                Spacer()
                                PwOtpRing(left: left, period: spec.period, size: 28)
                            }
                        }
                    }
                } else {
                    Button { Task { await s.unlock() } } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(tr("One-time password")).font(.caption).foregroundStyle(.secondary)
                            Text("••• •••").font(.title3.monospaced()).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func cardFields(_ v: PwVault, _ it: PwItem) -> some View {
        Section {
            if canRead, let raw = s.value(v, it, "card"), let card = PwCardValue.parse(raw) {
                if !card.number.isEmpty {
                    Button { copy(card.number, label: tr("Card number copied"), sensitive: true) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(tr("Card number")).font(.caption).foregroundStyle(.secondary)
                            Text(revealed ? card.number : "•••• •••• •••• \(card.number.suffix(4))").font(.body.monospaced()).foregroundStyle(.primary)
                        }
                    }
                }
                if let name = card.name, !name.isEmpty {
                    Button { copy(name, label: tr("Name copied"), sensitive: false) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(tr("Cardholder")).font(.caption).foregroundStyle(.secondary)
                            Text(name).foregroundStyle(.primary)
                        }
                    }
                }
                if let exp = card.listExp {
                    LabeledContent(tr("Expiry"), value: exp)
                }
                if let cvc = card.cvc, !cvc.isEmpty {
                    Button { copy(cvc, label: tr("Security code copied"), sensitive: true) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(tr("Security code")).font(.caption).foregroundStyle(.secondary)
                            Text(revealed ? cvc : "•••").font(.body.monospaced()).foregroundStyle(.primary)
                        }
                    }
                }
            } else {
                LabeledContent(tr("Card"), value: "•••• \(it.last4 ?? "")")
                if let exp = it.exp { LabeledContent(tr("Expiry"), value: exp) }
            }
        }
    }

    @ViewBuilder
    private func passkeyFields(_ v: PwVault, _ it: PwItem) -> some View {
        Section {
            if let rp = it.hosts.first { LabeledContent(tr("Website"), value: rp) }
            if canRead, let raw = s.value(v, it, "passkey"), let pk = try? PwPasskey.parse(raw) {
                LabeledContent(tr("Account"), value: pk.userName)
            }
        }
    }

    private func copy(_ value: String, label: String, sensitive: Bool) {
        if sensitive {
            UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: value]], options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(90)])
        } else {
            UIPasteboard.general.string = value
        }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        withAnimation(.easeInOut(duration: 0.16)) { toast = label }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(1500))
            withAnimation(.easeInOut(duration: 0.16)) { if toast == label { toast = nil } }
        }
    }
}

/// Unified All Items / Favorites list across all vaults (Phase 2 Option 3: Vaults & Categories Split).
struct PwAllItemsView: View {
    @EnvironmentObject var store: Store
    @ObservedObject var s: PwSession
    var favoritesOnly = false
    @State private var query = ""
    @State private var category = "all"

    private struct Entry: Identifiable {
        let vault: PwVault
        let item: PwItem
        var id: String { "\(vault.slug)/\(item.id)" }
    }

    private var entries: [Entry] {
        let all = (s.page?.vaults ?? []).flatMap { v in
            v.items.filter { !$0.archived && (!favoritesOnly || $0.favorite == true) }.map { Entry(vault: v, item: $0) }
        }
        let catFiltered = category == "all" ? all : all.filter { $0.item.kind == category }
        let matched = SearchMatch.filter(catFiltered, query) { e in
            [e.item.title, s.user(e.vault, e.item), e.vault.name, e.item.folder] + e.item.hosts.map(Optional.some)
        }
        return matched.sorted { a, b in
            let favA = a.item.favorite == true
            let favB = b.item.favorite == true
            if favA != favB { return favA && !favB }
            let t = a.item.title.localizedCaseInsensitiveCompare(b.item.title)
            return t != .orderedSame ? t == .orderedAscending : (s.user(a.vault, a.item) ?? "") < (s.user(b.vault, b.item) ?? "")
        }
    }

    var body: some View {
        List {
            if !favoritesOnly {
                Section {
                    Picker(tr("Category"), selection: $category) {
                        Text(tr("All")).tag("all")
                        Text(tr("Logins")).tag("login")
                        Text(tr("Cards")).tag("card")
                        Text(tr("Passkeys")).tag("passkey")
                        Text(tr("Notes")).tag("note")
                    }
                    .pickerStyle(.segmented)
                }
            }
            if s.page == nil {
                Section { SkeletonRows(count: 5) }
            } else if entries.isEmpty {
                Section {
                    if !SearchMatch.terms(query).isEmpty {
                        SearchEmptyView(query: query, things: tr("items")) { query = "" }
                    } else {
                        Text(favoritesOnly ? tr("No favorites yet. Tap the star on any item to pin it here and at the top of AutoFill.") : tr("No items yet."))
                            .foregroundStyle(.secondary)
                    }
                }
            } else {
                Section {
                    ForEach(entries) { e in
                        NavigationLink {
                            PwItemDetailView(s: s, vaultSlug: e.vault.slug, itemId: e.item.id).environmentObject(store)
                        } label: {
                            HStack(spacing: 12) {
                                PwItemAvatar(item: e.item, size: 34)
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(spacing: 4) {
                                        Text(e.item.title, highlighting: query).font(.subheadline.weight(.medium)).foregroundStyle(.primary).lineLimit(1)
                                        if e.item.favorite == true { Image(systemName: "star.fill").font(.caption2).foregroundStyle(.orange) }
                                    }
                                    if let u = s.user(e.vault, e.item) {
                                        Text(u, highlighting: query).font(.subheadline).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                                    }
                                    Text("\(PwVaultView.subtitle(e.item)) · \(e.vault.name)", highlighting: query).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
                                }
                                Spacer()
                                if e.item.fields["otp"] != nil { PwCodeChip(s: s, vault: e.vault, item: e.item) }
                            }
                        }
                    }
                }
            }
        }
        .pinnedSearch($query, prompt: tr("Search all vaults"))
        .navigationTitle(favoritesOnly ? tr("Favorites") : tr("All Items"))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { s.appeared() }
        .onDisappear { s.disappeared() }
        .toolbar {
            if !s.unlocked {
                Button { Task { await s.unlock() } } label: { Image(systemName: Biometry.name == "Touch ID" ? "touchid" : "faceid") }
                    .accessibilityLabel(tr("Open with {biometry}", ["biometry": Biometry.name]))
            }
        }
    }
}
