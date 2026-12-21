import Foundation
import Network
import SwiftUI

/// The connection capsule in the top bar (the list's and an open chat's): one small pill that shows only while
/// something is off. The same rule as web/connstatus.ts and Android's ConnStatus.kt; all three run every case of
/// web/connstatus.cases.json (ConnStatusTests): change them together. Times in ms, as in the cases.
enum ConnStatus {
    enum Kind: String { case none, reconnecting, unreachable, noInternet, updating, restarting, back }
    enum Tone: String { case warn, muted, ok }

    struct Input: Equatable {
        /// This phone's own network path: true has one, false none, nil not known yet.
        var path: Bool?
        /// The last read got no answer: view only with the saved copy.
        var offline: Bool
        /// A reconnect runs since then (the app came to the front, the network changed), no read answered or failed yet.
        var connectingSince: Double?
        /// The restart the server announced (RestartNotice.calm): "update" or "restart".
        var calm: String?
        /// Paired with a server (else Dreamshift on a computer).
        var server: Bool
        /// When the app reads again by itself while offline.
        var nextTryAt: Double?
        /// When an outage the capsule showed ended.
        var recoveredAt: Double?
        var now: Double
    }

    struct Status: Equatable {
        var kind: Kind
        /// English keys for tr().
        var text: String
        var short: String
        var tone: Tone
        var spinner: Bool
        var retry: Bool
        var seconds: Int?
    }

    static let reconnectingAfterMs: Double = 1000
    static let backMs: Double = 2000
    static let none = Status(kind: .none, text: "", short: "", tone: .muted, spinner: false, retry: false, seconds: nil)

    static func of(_ i: Input) -> Status {
        if i.path == false {
            return Status(kind: .noInternet, text: "No internet", short: "No internet", tone: .muted, spinner: false, retry: true, seconds: nil) // i18n-ignore: tr() keys (the capsule translates them)
        }
        if let calm = i.calm, i.offline || i.connectingSince != nil {
            return calm == "update"
                ? Status(kind: .updating, text: "Updating your server…", short: "Updating…", tone: .warn, spinner: true, retry: false, seconds: nil) // i18n-ignore: tr() keys (the capsule translates them)
                : Status(kind: .restarting, text: "Dreamshift is restarting…", short: "Restarting…", tone: .warn, spinner: true, retry: false, seconds: nil) // i18n-ignore: tr() keys (the capsule translates them)
        }
        if i.offline {
            var seconds: Int?
            if let at = i.nextTryAt, at > i.now { seconds = Int(((at - i.now) / 1000).rounded(.up)) }
            return Status(kind: .unreachable, text: i.server ? "Server not reachable" : "Dreamshift not reachable", short: "Not reachable",
                          tone: .warn, spinner: seconds == nil, retry: true, seconds: seconds)
        }
        if let since = i.connectingSince, i.now - since >= reconnectingAfterMs {
            return Status(kind: .reconnecting, text: "Reconnecting…", short: "Reconnecting…", tone: .warn, spinner: true, retry: false, seconds: nil) // i18n-ignore: tr() keys (the capsule translates them)
        }
        if let at = i.recoveredAt, i.now >= at, i.now - at < backMs {
            return Status(kind: .back, text: "Back online", short: "Back online", tone: .ok, spinner: false, retry: false, seconds: nil) // i18n-ignore: tr() keys (the capsule translates them)
        }
        return none
    }

    /// Ms to the next read by itself after `failures` reads in a row got no answer: 4, 8, 15, then every 30 s.
    static func retryDelay(_ failures: Int) -> Double {
        [4000, 8000, 15000, 30000][min(max(failures, 1), 4) - 1]
    }
}

/// This phone's own network path (NWPathMonitor): "No internet" shows at once, and the app reads again the moment a
/// path is back, instead of learning either only from a request that timed out.
@MainActor
final class NetPath: ObservableObject {
    static let shared = NetPath()
    /// nil until the monitor first reports.
    @Published private(set) var up: Bool?
    /// Called on the main actor when the path goes (false) or comes back (true).
    var onChange: (@MainActor (Bool) -> Void)?
    private let monitor = NWPathMonitor()

    private init() {
        #if DEBUG
        // Screenshots (scripts/ios-shots.sh): a phone without a network.
        if UserDefaults.standard.string(forKey: "demoConn") == "nointernet" { up = false; return }
        #endif
        monitor.pathUpdateHandler = { path in
            let now = path.status == .satisfied
            Task { @MainActor in NetPath.shared.set(now) }
        }
        monitor.start(queue: DispatchQueue(label: "dev.taskdesk.netpath", qos: .utility))
    }

    private func set(_ now: Bool) {
        let was = up
        guard was != now else { return }
        up = now
        // The first report only says how it is; a change after it acts (a missing path at start acts too).
        if was != nil || !now { onChange?(now) }
    }
}

/// The capsule itself, in the top bar of the list and of an open chat. Shows only while something is off; a tap opens
/// a small sheet with the reason, the time of the saved list and Retry now.
struct ConnCapsule: View {
    /// The most the text may take in the bar: the list's bar has room, an open chat's title needs its own.
    var maxText: CGFloat = 200
    /// Retry in the bar itself (the list); a chat's bar has less room, there it is in the sheet.
    var retryInBar = true
    @EnvironmentObject var store: Store
    @ObservedObject private var path = NetPath.shared
    @State private var tick = Date()
    @State private var details = false

    var body: some View {
        let s = store.connStatus(now: tick)
        Group {
            if s.kind != .none {
                pill(s)
                    .contentShape(Capsule())
                    .onTapGesture { details = true }
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel(Self.sentence(s))
                    .accessibilityHint(tr("Shows why and when it tries again"))
                    .accessibilityAddTraits(.isButton)
                    .accessibilityAction(named: tr("Retry now")) { store.retryNow() }
                    .accessibilityIdentifier("conn.capsule")
                    .transition(.opacity.combined(with: .scale(scale: 0.9)))
            }
        }
        .animation(.snappy, value: s.kind)
        // The seconds count down, Reconnecting… waits its second, Back online goes after two.
        .task(id: s.kind != .none || store.connectingSince != nil || store.recoveredAt != nil) {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(0.5))
                tick = Date()
                if store.connStatus(now: tick).kind == .none && store.connectingSince == nil && store.recoveredAt == nil { break }
            }
        }
        .sheet(isPresented: $details) { ConnDetails(status: s).environmentObject(store).presentationDetents([.height(260)]) }
    }

    private func pill(_ s: ConnStatus.Status) -> some View {
        let color = Self.color(s.tone)
        return HStack(spacing: 5) {
            if s.spinner { ProgressView().controlSize(.mini).tint(color) }
            else { Image(systemName: Self.icon(s.kind)).font(.caption2.weight(.bold)) }
            // The whole text where the bar has room, else the short one (German and French run long).
            ViewThatFits(in: .horizontal) {
                Text(Self.line(tr(s.text), s)).lineLimit(1)
                Text(tr(s.short) + (s.seconds.map { " · \($0) s" } ?? "")).lineLimit(1)
                Text(tr(s.short)).lineLimit(1)
            }
            .frame(maxWidth: maxText)
            .font(.caption.weight(.semibold))
            .monospacedDigit()
            if s.retry, retryInBar {
                Text("·").foregroundStyle(color.opacity(0.6))
                // Its own tap (a child's gesture wins over the capsule's): tries at once, no sheet.
                Text(tr("Retry")).font(.caption.weight(.bold)).lineLimit(1)
                    .contentShape(Rectangle())
                    .onTapGesture { store.retryNow() }
            }
        }
        .foregroundStyle(color)
        .padding(.horizontal, 9).padding(.vertical, 4)
        .background(color.opacity(0.14), in: Capsule())
        .fixedSize(horizontal: false, vertical: true)
    }

    /// "Server not reachable · next try 8 s".
    static func line(_ text: String, _ s: ConnStatus.Status) -> String {
        guard let n = s.seconds else { return text }
        return text + " · " + tr("next try {n} s", ["n": n])
    }

    static func sentence(_ s: ConnStatus.Status) -> String { line(tr(s.text), s) }

    static func color(_ tone: ConnStatus.Tone) -> Color {
        switch tone {
        case .warn: Palette.warn
        case .muted: Palette.inkMuted
        case .ok: Palette.live
        }
    }

    static func icon(_ kind: ConnStatus.Kind) -> String {
        switch kind {
        case .noInternet: "wifi.slash"
        case .back: "checkmark"
        default: "exclamationmark.triangle"
        }
    }
}

/// The capsule's sheet: why, from when the chats are, and Retry now.
struct ConnDetails: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let status: ConnStatus.Status

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label(tr(status.text), systemImage: ConnCapsule.icon(status.kind))
                .font(.headline).foregroundStyle(ConnCapsule.color(status.tone))
            Text(reason).font(.subheadline).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
            if let at = store.listAt {
                Text(tr("Chats are from {time}.", ["time": listTime(at)])).font(.subheadline).foregroundStyle(Palette.inkMuted)
            }
            Spacer(minLength: 0)
            if status.retry {
                Button { store.retryNow(); dismiss() } label: { Text(tr("Retry now")).frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
            }
        }
        .padding(20)
    }

    private var reason: String {
        switch status.kind {
        case .noInternet: tr("Your phone has no internet connection. What you see is the last copy; nothing is sent until it is back.")
        case .unreachable: tr("Your phone is online, but {host} does not answer. What you see is the last copy; nothing is sent until it answers.", ["host": Host.name])
        case .updating, .restarting: tr("It is back in a moment; nothing is lost.")
        case .reconnecting: tr("Getting the newest chats. Messages you send wait until the connection is back.")
        case .back, .none: tr("Connected again.")
        }
    }
}

/// The capsule as a top bar item of its own: on iOS 26 without the bar's shared glass, so it stands apart from the
/// group of buttons next to it instead of joining their pill.
struct ConnToolbarItem: ToolbarContent {
    var maxText: CGFloat = 200
    var retryInBar = true

    var body: some ToolbarContent {
        if #available(iOS 26, *) {
            ToolbarItem(placement: .topBarTrailing) { ConnCapsule(maxText: maxText, retryInBar: retryInBar) }
                .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarTrailing) { ConnCapsule(maxText: maxText, retryInBar: retryInBar) }
        }
    }
}
