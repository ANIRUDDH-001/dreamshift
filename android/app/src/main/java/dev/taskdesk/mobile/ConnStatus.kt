package dev.taskdesk.mobile

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The connection capsule in the top bar (the list's and an open chat's, ui/ConnCapsule.kt): one small pill that shows
 * only while something is off. The same rule as web/connstatus.ts and the iPhone's ConnStatus.swift; all three run
 * every case of web/connstatus.cases.json (ConnStatusTest): change them together. Times in ms.
 */
object ConnStatus {
    enum class Kind(val key: String) { NONE("none"), RECONNECTING("reconnecting"), UNREACHABLE("unreachable"), NO_INTERNET("noInternet"), UPDATING("updating"), RESTARTING("restarting"), BACK("back") }
    enum class Tone(val key: String) { WARN("warn"), MUTED("muted"), OK("ok") }

    data class Input(
        /** This phone's own network path: true has one, false none, null not known yet. */
        val path: Boolean?,
        /** The last read got no answer: view only with the saved copy. */
        val offline: Boolean,
        /** A reconnect runs since then (the app came to the front, the network changed, Retry). */
        val connectingSince: Long?,
        /** The restart the server announced (RestartNotice): "update" or "restart". */
        val calm: String?,
        /** Paired with a server (else Dreamshift on a computer). */
        val server: Boolean,
        /** When the app reads again by itself while offline. */
        val nextTryAt: Long?,
        /** When an outage the capsule showed ended. */
        val recoveredAt: Long?,
        val now: Long,
    )

    /** `text` and `short` are English keys for tr(). */
    data class Status(val kind: Kind, val text: String, val short: String, val tone: Tone, val spinner: Boolean, val retry: Boolean, val seconds: Int?)

    const val RECONNECTING_AFTER_MS = 1000L
    const val BACK_MS = 2000L
    val NONE = Status(Kind.NONE, "", "", Tone.MUTED, spinner = false, retry = false, seconds = null)

    fun of(i: Input): Status {
        if (i.path == false) return Status(Kind.NO_INTERNET, "No internet", "No internet", Tone.MUTED, spinner = false, retry = true, seconds = null)
        if (i.calm != null && (i.offline || i.connectingSince != null)) {
            return if (i.calm == "update") Status(Kind.UPDATING, "Updating your server…", "Updating…", Tone.WARN, spinner = true, retry = false, seconds = null)
            else Status(Kind.RESTARTING, "Dreamshift is restarting…", "Restarting…", Tone.WARN, spinner = true, retry = false, seconds = null)
        }
        if (i.offline) {
            val seconds = i.nextTryAt?.takeIf { it > i.now }?.let { ((it - i.now + 999) / 1000).toInt() }
            return Status(Kind.UNREACHABLE, if (i.server) "Server not reachable" else "Dreamshift not reachable", "Not reachable", Tone.WARN,
                spinner = seconds == null, retry = true, seconds = seconds)
        }
        if (i.connectingSince != null && i.now - i.connectingSince >= RECONNECTING_AFTER_MS) {
            return Status(Kind.RECONNECTING, "Reconnecting…", "Reconnecting…", Tone.WARN, spinner = true, retry = false, seconds = null)
        }
        if (i.recoveredAt != null && i.now >= i.recoveredAt && i.now - i.recoveredAt < BACK_MS) {
            return Status(Kind.BACK, "Back online", "Back online", Tone.OK, spinner = false, retry = false, seconds = null)
        }
        return NONE
    }

    /** Ms to the next read by itself after `failures` reads in a row got no answer: 4, 8, 15, then every 30 s. */
    fun retryDelay(failures: Int): Long = longArrayOf(4000, 8000, 15000, 30000)[failures.coerceIn(1, 4) - 1]
}

/**
 * What the capsule reads, kept by the Store (ui/ConnCapsule.kt shows it in every top bar without passing it through
 * each screen), and this phone's own network path (ConnectivityManager): "No internet" shows at once, and the app reads
 * again the moment a path is back, instead of learning either only from a request that timed out.
 */
object ConnState {
    data class Snapshot(
        val offline: Boolean = false,
        val connectingSince: Long? = null,
        val nextTryAt: Long? = null,
        val recoveredAt: Long? = null,
        /** When the list on screen was current (the last read, or the saved copy's time). */
        val listAt: Long? = null,
        val server: Boolean = true,
        val demo: Boolean = false,
    )

    private val _state = MutableStateFlow(Snapshot())
    val state: StateFlow<Snapshot> = _state.asStateFlow()
    private val _path = MutableStateFlow<Boolean?>(null)
    val path: StateFlow<Boolean?> = _path.asStateFlow()

    /** The capsule's Retry (the Store sets it). */
    @Volatile var retry: () -> Unit = {}
    /** The path went (false) or came back (true); the Store acts on it. */
    @Volatile var onPath: (Boolean) -> Unit = {}
    /** Screenshots (`--es demoConn unreachable`): each state of the capsule with the demo's list. */
    @Volatile var demo: String? = null

    fun update(f: (Snapshot) -> Snapshot) { _state.value = f(_state.value) }

    fun status(now: Long = System.currentTimeMillis()): ConnStatus.Status {
        (demo ?: if (RestartNotice.demo) "restart" else null)?.let { d ->
            var i = ConnStatus.Input(true, false, null, null, true, null, null, now)
            i = when (d) {
                "reconnecting" -> i.copy(connectingSince = now - 3000)
                "unreachable" -> i.copy(offline = true, nextTryAt = now + 8000)
                "nointernet" -> i.copy(path = false, offline = true)
                "restart" -> i.copy(offline = true, calm = "update")
                "back" -> i.copy(recoveredAt = now - 500)
                else -> i
            }
            return ConnStatus.of(i)
        }
        val s = _state.value
        if (s.demo) return ConnStatus.NONE
        val calm = when (RestartNotice.now(now)) { RestartNotice.Calm.UPDATE -> "update"; RestartNotice.Calm.RESTART -> "restart"; null -> null }
        return ConnStatus.of(ConnStatus.Input(_path.value, s.offline, s.connectingSince, calm, s.server, s.nextTryAt, s.recoveredAt, now))
    }

    private var watching = false

    /** Starts watching the phone's default network once (the app's Store calls it). */
    fun watch(ctx: Context) {
        if (watching) return
        watching = true
        val cm = ctx.getSystemService(ConnectivityManager::class.java) ?: return
        runCatching {
            // Now: a phone that opens without a network says so at once.
            val caps = cm.activeNetwork?.let { cm.getNetworkCapabilities(it) }
            _path.value = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
            cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) = set(true)
                override fun onLost(network: Network) = set(false)
                override fun onUnavailable() = set(false)
            })
        }
    }

    private fun set(up: Boolean) {
        if (_path.value == up) return
        _path.value = up
        onPath(up)
    }

    /** Tests: a path as given. */
    internal fun setPathForTest(up: Boolean?) { _path.value = up }
}
