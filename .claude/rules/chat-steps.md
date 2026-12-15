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
  - "web/stepsub.ts"
  - "web/stepsub.test.ts"
  - "web/stepsub.cases.json"
  - "server/stepsub.test.ts"
  - "server/editstats.ts"
  - "server/editstats.test.ts"
  - "ios/Taskdesk/StepSub.swift"
  - "ios/TaskdeskTests/StepSubTests.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/StepSub.kt"
  - "android/app/src/test/java/dev/taskdesk/mobile/StepSubTest.kt"
---

The agent's steps in the chat (one item model for every engine).

- `web/toolitem.ts` (pure, shared by server and web): `toolItem(ev)` gives every tool event `act` (command, read, edit, search, web, browser, computer, agent, skill, plan, tool), `label` (English), `labelKey` + `labelVars` (+ `labelSub` for `{sub}`) so each client translates it, `icon` (a name, each client maps it) and `source` (`{name}` of the integration: "Linear", "Computer", "Taskdesk"). Never throws, never JSON on a label; typing tools never show the typed text (passwords). Shell commands are unwrapped (`bash -lc`, `cd x &&`, `sudo`, env, `set -e`), paths tildified, labels cut at `LABEL_MAX` without splitting an emoji. Every label key is in `TOOL_LABEL_KEYS`, and `web/toolitem.test.ts` checks German for each on web, iOS and Android.
- Server: `addEvent` sets the fields, `patchEvent` relabels when name/input/file change, `normalizeEvent` backfills older stored events at read time (the stored file stays as it was). `server/mobile.ts` `slimEvents` sends the phones the item model plus `kv` (the opened step's lines `{k, v, d, label}`, max 30, each value 240), `cmd`, `result` (1500) and `running`. The runner's and Antigravity's JSON summary fallbacks use the label too.
- Opened step (`toolArgs`): never JSON. Plain values on the key's line, a list of plain values joined, objects and other lists as a heading line with their parts indented (depth `d`, to `ARG_DEPTH_MAX`, then "…"; at most `ARG_ROWS_MAX` lines, then "…"), empty values (`null`, `""`, `[]`, `{}`, `observe: {}`) left out. A step list (`[{tool, args}]`, cua_mac's run_steps) gives one line per step with that step's own `label` (the same rules by the parent's tool family; a typing sub-step may say what it typed, `Typed “{text}”`, since the opened step shows its arguments anyway; the closed line never). A click known only by a `uid`/`ref` reads "Clicked in the page"; the uid shows only opened. Each client turns rows into lines with `argLine`/`rowLine` and runs `web/toolargs.cases.json`.
- Group line (`web/toolgroup.ts`): the two kinds with the most steps (ties by `KIND_ORDER`), then "and N more"; integrations read "Used <name>"; one step shows that step; a live group shows the newest step's label, shimmering. iOS `ToolSteps.swift` and Android `ToolGroups.kt` port it; all three run `web/toolgroup.cases.json` (change them together).
- Clients: web `web/ToolSteps.tsx` (`ToolGroup`, `ToolRow`, `StepDetail`: key/value args, then `$ command`, then the output; Copy gives the input as JSON), iOS `ToolSteps.swift` (`ToolGroup` in `TaskDetailView`), Android `ui/ToolSteps.kt` (runs of tool and command rows collapse in `ChatScreen` through `ToolGroups.runs`/`collapse`).
- Lines added and removed ("+12 −3" on an edit step and summed on its group), for every engine (`server/editstats.ts`, pure): Claude Code and Taskdesk's loop from the edit's text (`toolStats`), ACP agents (Antigravity, Grok, …) from the call's diffs (`diffStats`: a real line diff of the whole texts, `lineDiff`, capped at `LINE_DIFF_CELLS`), else from the text they send (agy's `Content`, `Target`/`Replacement`); Codex's `file_change` names only paths, so git counts it (`gitsnap.ts changeStatsScript`, run as the owner like snapshots): each change against the tree the one before left, the first against the turn's rewind snapshot (else HEAD), in a temporary index (HEAD, the index and the files stay), one after the other per run (`codexChangeCounts`, `run.diffBase`); only where the checkout is on this machine. Tests `server/editstats.test.ts`, `server/gitsnap.test.ts` (real git), `server/antigravity.test.ts`.
- A subagent's progress on its `agent` step (`web/stepsub.ts`): `task.subagents` entries know the call that started them (`toolUseId`: Claude Code's `tool_use_id` of `task_started`, the ACP `toolCallId`; agy's `invoke_subagent` is an `Agent` step), and `runner.ts syncSubStep` copies their state onto that step as `sub` (`{status, toolUses, tokens, summary (≤400), startedAt, endedAt}`; a start or an end at once, progress at most every 3 s; a session's end marks running ones stopped there too). The phones get it through `slimEvents` (a running subagent's step is `running`). Closed: a quiet meta after the label (`subMetaText`: "Running · 12 tool uses · 1m 4s", "8 tool uses · 2m 3s", "Failed · …", its time ticking while it runs), a failed one has the red dot; opened: "Subagent result" with its summary. Web `SubMeta` in `ToolSteps.tsx`, iOS `StepSub.swift` (`SubMeta` in `ToolSteps.swift`), Android `StepSub.kt` (`SubMeta` in `ui/ToolSteps.kt`); all three run `web/stepsub.cases.json`.
