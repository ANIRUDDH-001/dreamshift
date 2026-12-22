package dev.taskdesk.mobile.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.ConnState
import dev.taskdesk.mobile.ConnStatus
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.delay
import java.text.DateFormat
import java.util.Date

/**
 * The connection capsule in a top bar's actions (the Chats list and an open chat), left of the bar's buttons: only
 * while something is off (ConnStatus). A tap opens a small sheet with the reason, from when the chats are and
 * Retry now; Retry in the capsule tries at once. The iPhone's ConnCapsule (ConnStatus.swift) is the same.
 *
 * It takes only the room the bar has left: the screen's width less the bar's other [buttons] (48 dp each) and [lead]
 * (the navigation icon and the least the title needs; with [title] its measured width), so the title is never
 * squeezed. Short of room, Retry moves into the sheet, then the text gets shorter, and where not even the short word
 * fits only the icon stays (never a cut word; the sheet says it whole).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConnCapsule(buttons: Int, lead: Dp = 96.dp, title: String? = null, retryInBar: Boolean = true) {
    val p = LocalPalette.current
    val titleWidth = title?.let { t ->
        val measurer = rememberTextMeasurer()
        val style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.SemiBold)
        with(LocalDensity.current) { measurer.measure(t, style, maxLines = 1).size.width.toDp() } + 8.dp
    }
    val room = LocalConfiguration.current.screenWidthDp.dp - 20.dp - 48.dp * buttons - (titleWidth ?: lead) - CHROME
    val withRetry = retryInBar && room - RETRY >= 90.dp
    val maxText = (if (withRetry) room - RETRY else room).coerceAtMost(200.dp)
    val iconOnly = maxText < 44.dp
    val snap by ConnState.state.collectAsState()
    val path by ConnState.path.collectAsState()
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    // The seconds count down, Reconnecting… waits its second, Back online goes after two.
    val watching = snap.offline || snap.connectingSince != null || snap.recoveredAt != null || path == false || ConnState.demo != null
    LaunchedEffect(watching) {
        while (watching) {
            now = System.currentTimeMillis()
            delay(500)
        }
        now = System.currentTimeMillis()
    }
    val s = ConnState.status(now)
    var details by remember { mutableStateOf(false) }
    AnimatedVisibility(s.kind != ConnStatus.Kind.NONE, enter = fadeIn(), exit = fadeOut()) {
        val color = toneColor(s.tone, p)
        // The whole text where it fits, else the short one (German and French run long): narrow phones take the short;
        // past the last: not even that fits, the icon alone. Only texts that differ count (Reconnecting… has one), else
        // the next level would show the same text, which is never laid out again.
        var level by remember(s.kind, maxText) { mutableStateOf(0) }
        val sentence = line(tr(s.text), s)
        val texts = listOf(sentence, tr(s.short) + (s.seconds?.let { " · $it s" } ?: ""), tr(s.short)).distinct()
        Row(
            Modifier
                .padding(end = 4.dp)
                .clip(CircleShape)
                .background(color.copy(alpha = 0.14f))
                .clickable(role = Role.Button, onClickLabel = tr("Shows why and when it tries again")) { details = true }
                .semantics { contentDescription = sentence }
                .testTag("conn.capsule")
                .padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            // Waiting shimmers (docs/ui.md: no spinners); the icon stays still.
            Icon(when (s.kind) {
                ConnStatus.Kind.BACK -> Icons.Filled.Check
                ConnStatus.Kind.NO_INTERNET -> Glyphs.WifiOff
                ConnStatus.Kind.RECONNECTING, ConnStatus.Kind.UPDATING, ConnStatus.Kind.RESTARTING -> Icons.Filled.Refresh
                else -> Icons.Filled.Warning
            }, null, Modifier.size(IconSize.inline), tint = color)
            if (!iconOnly && level < texts.size) Text(
                texts[level],
                color = color, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = maxText).then(if (s.spinner) Modifier.shimmer() else Modifier),
                onTextLayout = { if (it.hasVisualOverflow) level++ },
            )
            if (s.retry && withRetry) {
                Text("·", color = color.copy(alpha = 0.6f), fontSize = 12.sp)
                Text(tr("Retry"), color = color, fontSize = 12.sp, fontWeight = FontWeight.Bold, maxLines = 1,
                    modifier = Modifier.clip(RoundedCornerShape(4.dp)).clickable(role = Role.Button) { ConnState.retry() })
            }
        }
    }
    if (details) {
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(onDismissRequest = { details = false }, sheetState = sheet, containerColor = p.bg) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 20.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(tr(s.text.ifEmpty { "Connected again." }), color = toneColor(s.tone, p), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text(reason(s.kind), color = p.ink, style = MaterialTheme.typography.bodyMedium)
                snap.listAt?.let { at ->
                    Text(tr("Chats are from {time}.", "time" to listTime(at)), color = p.inkMuted, style = MaterialTheme.typography.bodyMedium)
                }
                if (s.retry) Button(onClick = { ConnState.retry(); details = false }, modifier = Modifier.fillMaxWidth()) { Text(tr("Retry now")) }
            }
        }
    }
}

/** The capsule's own padding, icon and gap; the "· Retry" part. */
private val CHROME = 40.dp
private val RETRY = 58.dp

/** "Server not reachable · next try 8 s". */
private fun line(text: String, s: ConnStatus.Status): String = s.seconds?.let { "$text · " + tr("next try {n} s", "n" to it) } ?: text

private fun toneColor(tone: ConnStatus.Tone, p: Palette): Color = when (tone) {
    ConnStatus.Tone.WARN -> p.warn
    ConnStatus.Tone.MUTED -> p.inkMuted
    ConnStatus.Tone.OK -> p.live
}

private fun reason(kind: ConnStatus.Kind): String = when (kind) {
    ConnStatus.Kind.NO_INTERNET -> tr("Your phone has no internet connection. What you see is the last copy; nothing is sent until it is back.")
    ConnStatus.Kind.UNREACHABLE -> tr("Your phone is online, but {host} does not answer. What you see is the last copy; nothing is sent until it answers.",
        "host" to if (ConnState.state.value.server) tr("the server") else "Dreamshift")
    ConnStatus.Kind.UPDATING, ConnStatus.Kind.RESTARTING -> tr("It is back in a moment; nothing is lost.")
    ConnStatus.Kind.RECONNECTING -> tr("Getting the newest chats. Messages you send wait until the connection is back.")
    ConnStatus.Kind.BACK, ConnStatus.Kind.NONE -> tr("Connected again.")
}

/** The time of the list: today only the time, else the date and time (the saved list can be weeks old). */
private fun listTime(at: Long): String {
    val d = Date(at)
    val today = android.text.format.DateUtils.isToday(at)
    return if (today) DateFormat.getTimeInstance(DateFormat.SHORT).format(d) else DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(d)
}
