import SwiftUI

/// The AutoFill sheet in the demo (`-demoAutofill password|code`, VaultView, scripts/ios-shots.sh): the extension's own
/// list (AutoFillList) over the opened sample vaults, as iOS shows it on Google's sign-in page. The real sheet runs only
/// inside Safari or another app, so the screenshots take this one. Demo data only; a tap does nothing.
@MainActor struct AutoFillDemoSheet: View {
    @ObservedObject var s: PwSession
    let mode: AutoFillMode
    let done: () -> Void
    private static let site = "accounts.google.com" // i18n-ignore: the demo's page

    var body: some View {
        NavigationStack {
            AutoFillList(page: s.page, sites: [Self.site], mode: mode, users: users, used: [:], usedSites: [:], codes: codes) { _ in }
                .navigationTitle(mode == .code ? tr("Verification code") : "Dreamshift")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel"), action: done) } }
        }
    }

    /// Every sample's username (a passkey's account from its key), as the extension knows them after one Face ID.
    private var users: [String: String] {
        var out: [String: String] = [:]
        for v in s.page?.vaults ?? [] {
            for it in v.items {
                let rec = "\(v.slug)/\(it.id)"
                if it.kind == "passkey" {
                    if let pk = s.value(v, it, "passkey").flatMap({ try? PwPasskey.parse($0) }) { out[rec] = pk.userName }
                } else if let u = s.user(v, it) {
                    out[rec] = u
                }
            }
        }
        return out
    }

    /// The live codes of the samples with one (the extension shows the code of the login a sign-in unlocked).
    private var codes: [String: PwTotp.Spec] {
        guard mode == .code else { return [:] }
        var out: [String: PwTotp.Spec] = [:]
        for v in s.page?.vaults ?? [] {
            for it in v.items where it.fields["otp"] != nil {
                if let spec = s.value(v, it, "otp").flatMap({ try? PwTotp.spec($0) }) { out["\(v.slug)/\(it.id)"] = spec }
            }
        }
        return out
    }
}
