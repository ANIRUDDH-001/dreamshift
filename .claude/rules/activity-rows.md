---
paths:
  - "server/activity.ts"
  - "server/activity.test.ts"
  - "web/linkcard.ts"
  - "web/linkcard.test.ts"
  - "web/linkcard.cases.json"
  - "ios/Taskdesk/LinkCard.swift"
  - "ios/TaskdeskTests/LinkCardTests.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/LinkCard.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/LinkCardRow.kt"
  - "android/app/src/test/java/dev/taskdesk/mobile/LinkCardTest.kt"
---

`server/activity.ts`: activity rows, one quiet pill in the chat (`ChatEvent` kind `activity`: `act`, `text`, optional `ref` link to another task, `who`) for what changes a task without a message: split and Keep together (in both tasks), merge and Keep separate, a card the agent closed, account/model/place switches, schedule, reminder, archive, rename, and another task's agent acting on it (`byOf`: the tool calls carry `via`, the task whose agent asked, also in single-user mode). Web `ActivityRow` in `web/Chat.tsx`, iPhone `ActivityRow` in `ios/Taskdesk/TaskDetailView.swift`; tests `server/activity.test.ts`.

A title cut at its limit (rename, `set_title`, a reminder's or scheduled run's title, a WhatsApp task, an Inbox conversation's session, a brought-in session) uses `clip` of `web/imagerefs.ts`: never half an emoji, which Node writes as a lone `\ud83d` that the iPhone's JSON decoder refuses for the whole answer. Test in `server/activity.test.ts`.

Pages and visuals (`act` `page`: a page the agent opened, `url`, `label`, `where`; `widget`: a visual it made, `title`, `html`, `url` its page in the task's preview, `widgetpreview.ts`) are cards, not pills. Web `PageCard` in `Chat.tsx` and `WidgetCard` in `Widget.tsx` (the visual drawn in the chat). The phone apps draw a card from `web/linkcard.ts` `linkCardOf` (icon, title, "{host}, opened in the browser/preview" or "Visual made by the agent", the time, and Open: a page opens like any link in the chat, the in-app browser or the preview; a visual opens its page in the preview; a page without a web address stays a pill): iOS `LinkCard.swift` (`LinkCardRow`), Android `LinkCard.kt` + `ui/LinkCardRow.kt`; all three run `web/linkcard.cases.json`. The phones get a visual without its HTML (`slimEvents`).
