---
paths:
  - "web/connstatus.ts"
  - "web/connstatus.cases.json"
  - "web/connstatus.test.ts"
  - "ios/Dreamshift/ConnStatus.swift"
  - "ios/DreamshiftTests/ConnStatusTests.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/ConnStatus.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/ConnCapsule.kt"
  - "android/app/src/test/java/dev/taskdesk/mobile/ConnStatusTest.kt"
---

# The connection capsule (phone apps)

A small pill in the top bar of the Chats list and of an open chat, left of the bar's buttons, that shows only while
something is off. One pure rule, `connStatus` in `web/connstatus.ts`, ported to `ConnStatus.of` (iPhone
`ConnStatus.swift`) and `ConnStatus.of` (Android `ConnStatus.kt`); all three run `web/connstatus.cases.json`
(`connstatus.test.ts`, `ConnStatusTests`, `ConnStatusTest`): change them together. The web and desktop app use it in a
later change.

- Inputs: the phone's own network path (iOS `NetPath`, an `NWPathMonitor`; Android `ConnState.watch`, the default
  network callback), the store's `offline`, `connectingSince` (set when the app comes to the front, the network changes
  or Retry runs; cleared by the first list read that answers or fails), `calm` (`RestartNotice`), `server`,
  `nextTryAt` (offline: reads again by itself after 4, 8, 15, then every 30 s, `retryDelay`) and `recoveredAt`.
- States: "Reconnecting…" (after 1 s, so a quick reconnect never blinks), "Server not reachable · next try 8 s · Retry",
  "No internet · Retry" (at once from the path, no timeout; the app is view only at once and reads nothing until a path
  is back), "Updating your server…" / "Dreamshift is restarting…", "Back online" for 2 s after an outage that lasted
  at least the 1 s before anything shows (a blip at the start says nothing). The capsule takes only the room the bar
  leaves: the width less the title (measured) and the bar's other buttons (`ConnCapsule.room`, Android's
  `ConnCapsule(buttons, title)`); short of room Retry moves into the sheet, then the short text (`short`), then the
  icon alone, never a cut word, and the title never goes (iPhone: where not even the icon fits, the short text is the
  title's subtitle, `ConnSubtitle`). A tap opens a sheet: the reason, "Chats are from …" (the list's time) and
  Retry now.
- After the app comes to the front it is not online before the server answered, but sends still wait for the
  connection (not refused as view only), so the outbox (`MessageOutbox`, `TextOutbox`, `VoiceOutbox`) works as before.
- No alert for being offline: only a refusal (403) shows "Not allowed" (iPhone `Store.failed`); a call that failed
  because the server was out of reach takes its change back quietly and shows a toast (iPhone `Store.failed`,
  Android `Store.call`'s `offlineToast`). The old low "Offline · view only" line is gone from the list and the chat.
- Screenshots: `-demoConn reconnecting|unreachable|nointernet|restart|back` (iPhone, `SHOTS_ONLY=conn`,
  `94-conn-*`, German `de-9-conn-*`), `--es demoConn …` on Android.
