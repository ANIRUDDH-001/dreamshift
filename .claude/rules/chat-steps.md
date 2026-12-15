---
paths:
  - "web/toolitem.ts"
  - "web/toolitem.test.ts"
  - "web/toolgroup.ts"
  - "web/toolgroup.test.ts"
  - "web/toolgroup.cases.json"
  - "web/toolargs.cases.json"
  - "web/ToolSteps.tsx"
  - "web/css/tool-steps.css"
  - "web/i18n/de/tools.ts"
  - "server/toolitem.test.ts"
  - "ios/Taskdesk/ToolSteps.swift"
  - "ios/TaskdeskTests/ToolStepsTests.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/ToolGroups.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/ToolSteps.kt"
  - "android/app/src/test/java/dev/taskdesk/mobile/ToolGroupsTest.kt"
  - "web/noteitem.ts"
  - "web/noteitem.test.ts"
  - "web/noteitem.cases.json"
  - "web/css/note-row.css"
  - "server/noteitem.test.ts"
  - "ios/Taskdesk/NoteRow.swift"
  - "ios/TaskdeskTests/NoteRowTests.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/Notes.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/NoteRow.kt"
  - "android/app/src/test/java/dev/taskdesk/mobile/NoteRowTest.kt"
---

The agent's steps in the chat (one item model for every engine).

- `web/toolitem.ts` (pure, shared by server and web): `toolItem(ev)` gives every tool event `act` (command, read, edit, search, web, browser, computer, agent, skill, plan, tool), `label` (English), `labelKey` + `labelVars` (+ `labelSub` for `{sub}`) so each client translates it, `icon` (a name, each client maps it) and `source` (`{name}` of the integration: "Linear", "Computer", "Taskdesk"). Never throws, never JSON on a label; typing tools never show the typed text (passwords). Shell commands are unwrapped (`bash -lc`, `cd x &&`, `sudo`, env, `set -e`), paths tildified, labels cut at `LABEL_MAX` without splitting an emoji. Every label key is in `TOOL_LABEL_KEYS`, and `web/toolitem.test.ts` checks German for each on web, iOS and Android.
- Server: `addEvent` sets the fields, `patchEvent` relabels when name/input/file change, `normalizeEvent` backfills older stored events at read time (the stored file stays as it was). `server/mobile.ts` `slimEvents` sends the phones the item model plus `kv` (the opened step's lines `{k, v, d, label}`, max 30, each value 240), `cmd`, `result` (1500) and `running`. The runner's and Antigravity's JSON summary fallbacks use the label too.
- Opened step (`toolArgs`): never JSON. Plain values on the key's line, a list of plain values joined, objects and other lists as a heading line with their parts indented (depth `d`, to `ARG_DEPTH_MAX`, then "…"; at most `ARG_ROWS_MAX` lines, then "…"), empty values (`null`, `""`, `[]`, `{}`, `observe: {}`) left out. A step list (`[{tool, args}]`, cua_mac's run_steps) gives one line per step with that step's own `label` (the same rules by the parent's tool family; a typing sub-step may say what it typed, `Typed “{text}”`, since the opened step shows its arguments anyway; the closed line never). A click known only by a `uid`/`ref` reads "Clicked in the page"; the uid shows only opened. Each client turns rows into lines with `argLine`/`rowLine` and runs `web/toolargs.cases.json`.
- Group line (`web/toolgroup.ts`): the two kinds with the most steps (ties by `KIND_ORDER`), then "and N more"; integrations read "Used <name>"; one step shows that step; a live group shows the newest step's label, shimmering. iOS `ToolSteps.swift` and Android `ToolGroups.kt` port it; all three run `web/toolgroup.cases.json` (change them together).
- Clients: web `web/ToolSteps.tsx` (`ToolGroup`, `ToolRow`, `StepDetail`: key/value args, then `$ command`, then the output; Copy gives the input as JSON), iOS `ToolSteps.swift` (`ToolGroup` in `TaskDetailView`), Android `ui/ToolSteps.kt` (runs of tool and command rows collapse in `ChatScreen` through `ToolGroups.runs`/`collapse`).
- Taskdesk's own lines (`web/noteitem.ts`, pure): status lines, errors and the messages Taskdesk sends the agent in the person's place (user `by: 'system'`) get `labelKey` + `labelVars` (+ `labelSubs`, nested parts such as a reason inside a retry line), `icon` (info, retry, warn, danger, computer, folder, rewind, lock, clock, fork, plug) and `tone` (info, retry, warn, danger). The server sets them in `addEvent`/`patchEvent` and fills them in for old events in `normalizeEvent` by matching the English text against the templates (most fixed text first; a system message by its first line; a quoted “{x}” is never matched as a part); an explicit tone where the event is made wins. A text without a template keeps its words (info, or danger for an error). Every key and part has German on web, iOS (`i18n-de-notes.json`) and Android (`de-notes.json`); all three run `web/noteitem.cases.json`. A retry series counts up in one row (`retryNote` in `server/store.ts`, a patch of the text). The tone says how a line may be treated: warn and danger lines must stay in sight, info and retry lines are quiet (for a fold of steps). Clients: web `NoteRow` in `Chat.tsx` (`web/css/note-row.css`, body size), iOS `NoteRow.swift`, Android `ui/NoteRow.kt`.
