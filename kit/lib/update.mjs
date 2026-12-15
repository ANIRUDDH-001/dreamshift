// The kit is part of Taskdesk: it updates with Taskdesk (Mac: scripts/update-mac.sh, every 5 minutes; server: every
// deploy copies it to /opt/taskdesk/kit). It never pulls or updates itself. `taskdesk update` and the version
// lines of doctor and status only say so.
import { KIT } from './util.mjs'

export const TASKDESK_UPDATE = 'The kit is part of Taskdesk now: it updates with Taskdesk (Mac: by itself within minutes, now with scripts/update-mac.sh; server: by itself every 5 minutes, or Update now in the app (⇧⌘U); by hand sudo /opt/taskdesk-deploy/scripts/update-server.sh).'

/** `taskdesk update` (and the sync job, quietly): nothing to do here, Taskdesk brings the kit. */
export function update({ background = false } = {}) {
  if (!background) console.log(TASKDESK_UPDATE)
  return { status: 'taskdesk' }
}

/** The version and update lines of doctor and status. */
export function versionLines() {
  return [`part of Taskdesk (${KIT})`, TASKDESK_UPDATE]
}
