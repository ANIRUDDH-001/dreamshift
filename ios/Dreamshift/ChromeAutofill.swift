import SwiftUI

/// AutoFill in Chrome on the person's computer (docs/passwords.md "AutoFill in Chrome"; web `ChromeAutofill` and
/// `NoAutoSignIn` in web/PasswordVaults.tsx, Android ui/ChromeAutofill.kt): the Dreamshift extension offers the logins
/// on sign-in pages, the desktop app opens one after the person's yes, and with this switch on a pick also signs in.
/// The phone only sets the person's switches (stored on the server, GET/POST /api/settings/personal): it fills nothing
/// in Chrome itself. Its own AutoFill in other apps is Fill in other apps (FillOtherApps.swift).

/// Settings › Passwords and keys › AutoFill: the one switch.
struct ChromeAutofillSection: View {
    @EnvironmentObject var store: Store
    @State private var personal: PersonalSettings?
    @State private var error: String?
    private typealias P = SettingsTree.Passwords

    var body: some View {
        Section {
            if let p = personal {
                Toggle(tr(P.autoSignIn), isOn: Binding(get: { p.autoSignIn ?? true }, set: { on in Task { await set(on) } }))
                    .tint(Palette.live)
            } else {
                SkeletonRows(count: 1, meta: false, trailing: .toggle)
            }
        } header: { Text(tr(P.autofill)) } footer: {
            Text(error ?? tr("Applies to Chrome on your computer: Dreamshift there offers your logins on sign-in pages. On: a pick also signs you in, step by step (email, password, code). Off: it only fills. One unlock covers one sign-in: the same login on the same site fills again without asking for 90 seconds."))
                .foregroundStyle(error == nil ? Color.secondary : Color.red)
        }
        .task { await load() }
    }

    private func load() async {
        do { personal = try await store.api?.personalSettings() } catch { self.error = error.localizedDescription }
    }

    private func set(_ on: Bool) async {
        guard let api = store.api, let before = personal else { return }
        personal?.autoSignIn = on
        error = nil
        do { personal = try await api.setPersonal("autoSignIn", on) } catch {
            personal = before
            self.error = error.localizedDescription
        }
    }
}

/// A login's own "Don't sign in automatically" (the item view): AutoFill in Chrome only fills this login.
struct NoAutoSignInSection: View {
    @EnvironmentObject var store: Store
    let itemId: String
    @State private var personal: PersonalSettings?
    @State private var error: String?

    var body: some View {
        Section {
            if let p = personal {
                Toggle(tr("Don't sign in automatically"), isOn: Binding(get: { (p.noAutoSignIn ?? []).contains(itemId) }, set: { off in Task { await set(off) } }))
                    .tint(Palette.live)
            } else {
                SkeletonRows(count: 1, meta: false, trailing: .toggle)
            }
        } footer: {
            Text(error ?? tr(personal?.autoSignIn == false ? "Off for every login in Settings › Passwords and keys › AutoFill" : "AutoFill in Chrome on your computer fills this login and leaves the sign-in click to you"))
                .foregroundStyle(error == nil ? Color.secondary : Color.red)
        }
        .task {
            do { personal = try await store.api?.personalSettings() } catch { self.error = error.localizedDescription }
        }
    }

    private func set(_ off: Bool) async {
        guard let api = store.api, let before = personal else { return }
        var ids = Set(before.noAutoSignIn ?? [])
        if off { ids.insert(itemId) } else { ids.remove(itemId) }
        personal?.noAutoSignIn = Array(ids)
        error = nil
        do { personal = try await api.setPersonal("noAutoSignIn", ["id": itemId, "off": off]) } catch {
            personal = before
            self.error = error.localizedDescription
        }
    }
}
