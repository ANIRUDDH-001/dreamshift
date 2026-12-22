// The connection capsule in the phone apps' top bar (iPhone ConnStatus.swift, Android ConnStatus.kt; the web and the
// desktop app follow): one small pill that shows only while something is off, and what it says. Pure; every app runs
// the cases of connstatus.cases.json (connstatus.test.ts, ConnStatusTests, ConnStatusTest): change them together.
//
// Inputs, all times in ms:
// - path: this device's own network (iOS NWPathMonitor, Android ConnectivityManager): true has a path, false none,
//   null not known yet. No path says "No internet" at once, without waiting for a request to time out.
// - offline: the last read got no answer within its budget: the app is view only with its saved copy.
// - connectingSince: a reconnect runs since then (the app came to the front, the network changed) and no read has
//   answered or failed yet. Shown after RECONNECTING_AFTER_MS, so a quick reconnect never blinks.
// - calm: calmState's answer for this outage (web/restartnotice.ts): the server said it restarts or updates.
// - server: the app is paired with a server (else Dreamshift on someone's computer).
// - nextTryAt: when the app reads again by itself while offline (null: a try runs now or none is planned).
// - recoveredAt: when an outage the capsule showed ended; "Back online" shows for BACK_MS after it.

export const RECONNECTING_AFTER_MS = 1000;
export const BACK_MS = 2000;

export type ConnKind = 'none' | 'reconnecting' | 'unreachable' | 'noInternet' | 'updating' | 'restarting' | 'back';
export type ConnTone = 'warn' | 'muted' | 'ok';

export type ConnInput = {
  path: boolean | null;
  offline: boolean;
  connectingSince: number | null;
  calm: 'update' | 'restart' | null;
  server: boolean;
  nextTryAt: number | null;
  recoveredAt: number | null;
  now: number;
};

export type ConnStatus = {
  kind: ConnKind;
  /** The capsule's text, an English key for tr(); '' when nothing shows. */
  text: string;
  /** The same for a narrow bar (German and French run long). */
  short: string;
  tone: ConnTone;
  /** A small spinner: a try runs now. */
  spinner: boolean;
  /** Retry shows (tries at once). */
  retry: boolean;
  /** Whole seconds to the next try by itself, null when none is planned or a try runs. */
  seconds: number | null;
};

const NONE: ConnStatus = { kind: 'none', text: '', short: '', tone: 'muted', spinner: false, retry: false, seconds: null };

export function connStatus(i: ConnInput): ConnStatus {
  if (i.path === false) {
    return { kind: 'noInternet', text: 'No internet', short: 'No internet', tone: 'muted', spinner: false, retry: true, seconds: null }; // i18n-ignore: a key, each app translates it
  }
  if (i.calm && (i.offline || i.connectingSince !== null)) {
    return i.calm === 'update'
      ? { kind: 'updating', text: 'Updating your server…', short: 'Updating…', tone: 'warn', spinner: true, retry: false, seconds: null } // i18n-ignore: a key, each app translates it
      : { kind: 'restarting', text: 'Dreamshift is restarting…', short: 'Restarting…', tone: 'warn', spinner: true, retry: false, seconds: null }; // i18n-ignore: a key, each app translates it
  }
  if (i.offline) {
    const seconds = i.nextTryAt !== null && i.nextTryAt > i.now ? Math.ceil((i.nextTryAt - i.now) / 1000) : null;
    return {
      kind: 'unreachable',
      text: i.server ? 'Server not reachable' : 'Dreamshift not reachable', // i18n-ignore: a key, each app translates it
      short: 'Not reachable',
      tone: 'warn',
      spinner: seconds === null,
      retry: true,
      seconds,
    };
  }
  if (i.connectingSince !== null && i.now - i.connectingSince >= RECONNECTING_AFTER_MS) {
    return { kind: 'reconnecting', text: 'Reconnecting…', short: 'Reconnecting…', tone: 'warn', spinner: true, retry: false, seconds: null }; // i18n-ignore: a key, each app translates it
  }
  if (i.recoveredAt !== null && i.now >= i.recoveredAt && i.now - i.recoveredAt < BACK_MS) {
    return { kind: 'back', text: 'Back online', short: 'Back online', tone: 'ok', spinner: false, retry: false, seconds: null }; // i18n-ignore: a key, each app translates it
  }
  return NONE;
}

/** When the app reads again by itself after `failures` reads in a row got no answer: 4, 8, 15, then every 30 s. */
export function retryDelay(failures: number): number {
  return [4000, 8000, 15000, 30000][Math.min(Math.max(failures, 1), 4) - 1];
}
