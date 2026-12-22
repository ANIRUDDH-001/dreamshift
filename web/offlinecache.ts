// The last copy of the task list and the recent chats on this device, so a reload or a restart without a connection
// shows them (view only) instead of an error page. The phone apps do the same (iPhone ListCache/ChatCache, Android's
// saved list). Only what the lists and chats show: the slim task list (GET /api/tasks?archived=none), the events of
// the last chats opened here and who I am (a few fields of /api/me). Never settings, keys, passwords or logins.
//
// IndexedDB belongs to the page's origin, so every server (and the Dreamshift network's proxy port per server) has its
// own copy; the desktop app also clears it when its server changes (electron/main.cjs clearOldCopy). Within one origin
// the copy belongs to one person: a different person's /api/me clears it before anything is written, and the copy
// shown offline is only ever the last person's, who used this browser profile. Signed out (401/403 at start): cleared.
// The service worker (web/public/sw.js) keeps the app's own files, so the page loads at all without a connection.
import type { ChatEvent, Task } from './api.ts';
import type { Me } from './team.ts';

/** Bump when the saved shape changes: an older copy is dropped, never read in a shape it does not have. */
export const COPY_VERSION = 1;
/** A copy older than this is not shown (and dropped). */
export const MAX_AGE_MS = 14 * 24 * 3600_000;
/** How many chats are kept: the ones opened last here. */
export const MAX_CHATS = 20;
/** Of each chat, its newest events. */
export const MAX_EVENTS = 300;
/** The first write after the app went live, then at most one write per this long. */
export const FIRST_WRITE_MS = 1000;
export const WRITE_EVERY_MS = 10_000;
/** How long the start waits for the first list before it shows the copy (a server that does not answer at all). */
export const BOOT_WAIT_MS = 4000;

/** A key-value store (IndexedDB in the app, a Map in tests). */
export type KV = {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  clear(): Promise<void>;
};

/** Who I am, as much of /api/me as the lists need to draw the same (owners, Mine / Everyone). */
export type CopyMe = Pick<Me, 'person' | 'name' | 'multiplayer' | 'admin' | 'workingChip' | 'brandRevealed'> & { people?: { id: string; name: string; color?: string; admin: boolean }[] };
export type Copy = { savedAt: number; me: CopyMe; tasks: Task[]; chats: [string, ChatEvent[]][] };

/** The person a copy belongs to (single-user: one fixed name). */
export const personOf = (me: Pick<Me, 'person'> | null | undefined): string => (me?.person ? `p:${me.person}` : 'single');

export function slimMe(me: Me): CopyMe {
  const out: CopyMe = { person: me.person ?? null, multiplayer: !!me.multiplayer };
  if (typeof me.name === 'string') out.name = me.name;
  if (typeof me.admin === 'boolean') out.admin = me.admin;
  if (typeof me.workingChip === 'boolean') out.workingChip = me.workingChip;
  if (typeof me.brandRevealed === 'boolean') out.brandRevealed = me.brandRevealed;
  if (Array.isArray(me.people)) out.people = me.people.map((p) => ({ id: p.id, name: p.name, admin: !!p.admin, ...(p.color ? { color: p.color } : {}) }));
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const okEvent = (e: unknown): e is ChatEvent => isObj(e) && typeof e.id === 'string' && typeof e.at === 'number';
const okTask = (t: unknown): t is Task => isObj(t) && typeof t.id === 'string' && typeof t.createdAt === 'number' && typeof t.updatedAt === 'number';

/** A saved record, checked: its version, its person and its age. Anything else is null (and gets dropped). */
function record(raw: unknown, person: string | null, now: number): Record<string, unknown> | null {
  if (!isObj(raw) || raw.v !== COPY_VERSION || typeof raw.person !== 'string' || typeof raw.savedAt !== 'number') return null;
  if (person !== null && raw.person !== person) return null;
  if (raw.savedAt > now + 60_000 || now - raw.savedAt > MAX_AGE_MS) return null;
  return raw;
}

/**
 * The copy to show, or null when there is none that fits. A copy that does not read (another version, too old, a
 * broken record, a different person in one of its parts) is cleared, never shown in part.
 */
export async function readCopy(kv: KV, now = Date.now()): Promise<Copy | null> {
  let raw: unknown;
  try {
    raw = await kv.get('last');
  } catch {
    return null;
  }
  if (raw === undefined) return null;
  const drop = async () => {
    await kv.clear().catch(() => {});
    return null;
  };
  const last = record(raw, null, now);
  if (!last) return drop();
  const person = last.person as string;
  try {
    const list = record(await kv.get('list'), person, now);
    if (!list || !isObj(list.me) || !Array.isArray(list.tasks) || !list.tasks.every(okTask)) return drop();
    const me = list.me as CopyMe;
    if (personOf(me) !== person) return drop();
    const index = record(await kv.get('chats'), person, now);
    const chats: [string, ChatEvent[]][] = [];
    const ids = index && Array.isArray(index.ids) ? (index.ids as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, MAX_CHATS) : [];
    for (const id of ids) {
      const c = record(await kv.get(`chat:${id}`), person, now);
      if (c && Array.isArray(c.events) && c.events.every(okEvent)) chats.push([id, c.events as ChatEvent[]]);
    }
    return { savedAt: list.savedAt as number, me, tasks: list.tasks as Task[], chats };
  } catch {
    return drop();
  }
}

/** The chats opened last first, without repeats, at most MAX_CHATS. */
export function touchChat(order: readonly string[], id: string): string[] {
  return [id, ...order.filter((x) => x !== id)].slice(0, MAX_CHATS);
}

export type Saver = {
  /** The live list and who I am changed (only while the app is live, never from the copy itself). */
  list(me: Me, tasks: readonly Task[]): void;
  /** A chat was opened: it is kept (the last MAX_CHATS). */
  opened(id: string): void;
  /** Write what changed now (tests; the timers call it). */
  flush(): Promise<void>;
  /** Look for changed chats (their events change without the list). */
  poke(): void;
  stop(): void;
};

/**
 * Keeps the copy up to date, throttled: the first write FIRST_WRITE_MS after the first change, then at most one per
 * WRITE_EVERY_MS. Only what changed is written (the list, each chat by its own record). A person other than the one
 * the store holds clears it first.
 */
export function createSaver(opts: {
  kv: KV;
  chatOf: (id: string) => readonly ChatEvent[] | undefined;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  /** After each write that left a whole copy (list written). */
  onSaved?: () => void;
}): Saver {
  const { kv, chatOf } = opts;
  const now = opts.now ?? Date.now;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let me: Me | null = null;
  let tasks: readonly Task[] | null = null;
  // The chats opened last first. A new start of the app goes on with the order the copy had (`read`).
  let order: string[] = [];
  let read = false;
  let listDirty = false;
  let storedPerson: string | null | undefined; // undefined: not read yet
  // The chats with a record in the store, and the index as it was written last.
  const stored = new Set<string>();
  let savedOrder: string[] = [];
  // The events each chat had when it was written: a chat is written again only when its list changed.
  const savedChats = new Map<string, readonly ChatEvent[]>();
  let timer: unknown = null;
  let lastWrite = 0;
  let writing: Promise<void> | null = null;
  let stopped = false;

  const schedule = () => {
    if (stopped || timer) return;
    const wait = lastWrite ? Math.max(0, lastWrite + WRITE_EVERY_MS - now()) : FIRST_WRITE_MS;
    timer = setTimer(() => {
      timer = null;
      void flush();
    }, wait);
  };

  const write = async () => {
    if (!me || !tasks) return;
    const person = personOf(me);
    if (storedPerson === undefined) {
      const last = await kv.get('last').catch(() => null);
      storedPerson = isObj(last) && typeof last.person === 'string' ? last.person : null;
    }
    if (storedPerson !== person) {
      // Another person's copy (or none): it goes before a single record of this person is written.
      await kv.clear();
      stored.clear();
      savedChats.clear();
      savedOrder = [];
      storedPerson = null;
      read = true;
      listDirty = true;
    } else if (!read) {
      read = true;
      const index = await kv.get('chats').catch(() => null);
      const ids = isObj(index) && index.person === person && Array.isArray(index.ids) ? index.ids.filter((x): x is string => typeof x === 'string') : [];
      for (const id of ids) stored.add(id);
      savedOrder = ids;
      order = [...order, ...ids.filter((id) => !order.includes(id))].slice(0, MAX_CHATS);
    }
    const at = now();
    const stamp = { v: COPY_VERSION, person, savedAt: at };
    let changed = false;
    for (const id of order) {
      const events = chatOf(id);
      if (!events || savedChats.get(id) === events) continue;
      await kv.put(`chat:${id}`, { ...stamp, events: events.slice(-MAX_EVENTS) });
      savedChats.set(id, events);
      stored.add(id);
      changed = true;
    }
    // A chat kept from an earlier start that is not loaded now stays with its record, in its place.
    const kept = order.filter((id) => stored.has(id));
    if (kept.join() !== savedOrder.join()) {
      for (const id of [...stored]) {
        if (kept.includes(id)) continue;
        await kv.del(`chat:${id}`);
        stored.delete(id);
        savedChats.delete(id);
      }
      await kv.put('chats', { ...stamp, ids: kept });
      savedOrder = kept;
      changed = true;
    }
    if (listDirty || changed || storedPerson !== person) {
      // The list carries the time the copy is from: also a chat that changed alone makes it newer.
      await kv.put('list', { ...stamp, me: slimMe(me), tasks: [...tasks] });
      listDirty = false;
      // Written last: a copy whose parts were not all written yet is not found.
      await kv.put('last', stamp);
      storedPerson = person;
      opts.onSaved?.();
    }
  };

  const flush = async () => {
    if (writing) return writing;
    if (!me || !tasks) return; // nothing live yet: the first write still comes FIRST_WRITE_MS after it is
    lastWrite = now();
    writing = write()
      .catch(() => {
        // A full disk or a private window: the app runs on without a copy.
      })
      .finally(() => {
        writing = null;
      });
    return writing;
  };

  return {
    list(m, t) {
      if (stopped) return;
      if (m !== me || t !== tasks) listDirty = true;
      me = m;
      tasks = t;
      schedule();
    },
    opened(id) {
      if (stopped || order[0] === id) return;
      order = touchChat(order, id);
      schedule();
    },
    flush,
    poke() {
      if (me && tasks) schedule();
    },
    stop() {
      stopped = true;
      if (timer) clearTimer(timer);
      timer = null;
    },
  };
}

/**
 * What the start does when its first reads of /api/me and the list did not bring them. `timedOut`: BOOT_WAIT_MS passed;
 * it counts only while a read has not ended at all (a server that does not answer). Reads that ended with an answer
 * that is not the app's (a page that is not JSON, a 404) leave the app as before.
 */
export function bootPlan(status: { me?: number | 'net'; tasks?: number | 'net' }, timedOut: boolean): 'copy' | 'clear' | 'none' {
  const all = [status.me, status.tasks];
  // Signed out (an auth proxy, a hosted account): the copy goes, it is nobody's to see now.
  if (all.some((s) => s === 401 || s === 403)) return 'clear';
  if (all.some((s) => s === 'net' || (typeof s === 'number' && s >= 500))) return 'copy';
  return timedOut && all.some((s) => s === undefined) ? 'copy' : 'none';
}

/**
 * Whether the saver may keep what the app shows now: live (connected, not the copy itself) and both who I am and the
 * list came live since the last (re)connect. Right after a reconnect the app still shows the copy's list until the
 * first live load lands: that is never written back with a fresh time.
 */
export function mayKeepCopy(s: { connected: boolean; showingCopy: boolean; loaded: boolean; me: unknown; liveMe: boolean; liveTasks: boolean }): boolean {
  return s.connected && !s.showingCopy && s.loaded && !!s.me && s.liveMe && s.liveTasks;
}

/** Whether the app shows its saved copy right now (<html data-offline-copy>, set by App). */
export const offlineCopyShown = () => typeof document !== 'undefined' && document.documentElement.dataset.offlineCopy === '1';

/**
 * Whether a page the service worker served from its copy is an older build than the server's (`/api/build`, a hash of
 * index.html): then it loads once more, once live, so nobody keeps working on an old build. `tried`: it reloaded for
 * this build already (sessionStorage), never a loop.
 */
export function staleCopyBuild(copyBuild: string | null | undefined, liveBuild: string | null | undefined, tried: boolean): boolean {
  return !!copyBuild && !!liveBuild && liveBuild !== '0' && copyBuild !== liveBuild && !tried;
}

/**
 * The list after the first live load that followed a start from the copy: tasks only the copy had (deleted, moved to
 * the archive or no longer shown meanwhile) go, so nothing of the copy stays behind the live list. Tasks the live list
 * has, and tasks that came live since (not in the copy), stay.
 */
export function dropCopyOnly<T extends { id: string }>(list: T[], loaded: readonly { id: string }[], copyIds: ReadonlySet<string>): T[] {
  if (!copyIds.size) return list;
  const live = new Set(loaded.map((t) => t.id));
  const out = list.filter((t) => live.has(t.id) || !copyIds.has(t.id));
  return out.length === list.length ? list : out;
}

/** The copy's time as the status bar says it: "17:17" today, else "Mon 17:17" within a week, else the date. */
export function copyTime(at: number, now = Date.now(), locale?: string): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const day = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  if (day(d) === day(new Date(now))) return time;
  if (now - at < 6 * 24 * 3600_000) return `${d.toLocaleDateString(locale, { weekday: 'short' })} ${time}`;
  return `${d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} ${time}`;
}

// --- IndexedDB (the browser and the desktop app) ---

const DB = 'dreamshift-offline';
const STORE = 'copy';

/** The store in IndexedDB, or null where there is none (old browsers, some private windows). */
export function indexedKV(idb: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): KV | null {
  if (!idb) return null;
  let opening: Promise<IDBDatabase> | null = null;
  const open = () =>
    (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = idb.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        opening = null;
        reject(req.error);
      };
    }));
  async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  return {
    get: (key) => run('readonly', (s) => s.get(key)),
    put: async (key, value) => void (await run('readwrite', (s) => s.put(value, key))),
    del: async (key) => void (await run('readwrite', (s) => s.delete(key))),
    clear: async () => void (await run('readwrite', (s) => s.clear())),
  };
}

/** Where a copy can be kept: a real page of the app (not the demo, not a test without IndexedDB). */
export const copyPossible = (demo: boolean) => !demo && typeof indexedDB !== 'undefined';

// --- The app's own files (web/public/sw.js) ---

/** Register the service worker that keeps the app's files for a start without a connection. Needs a secure context
 *  (HTTPS, localhost, the Dreamshift network's proxy on 127.0.0.1; the desktop app also trusts a tailnet address, see
 *  electron/connect.cjs trustedInsecureOrigin). Elsewhere the copy is still kept but a reload offline cannot show it. */
export function registerShell(): void {
  if (typeof window === 'undefined' || !window.isSecureContext || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register('/sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then((reg) => {
      // The files this page loaded before the worker ran (the first start) or as it went (lazy parts, fonts): kept too.
      const urls = performance
        .getEntriesByType('resource')
        .map((e) => e.name)
        .filter((u) => {
          try {
            const p = new URL(u);
            return p.origin === location.origin && p.pathname.startsWith('/assets/');
          } catch {
            return false;
          }
        });
      reg.active?.postMessage({ type: 'ds-keep-assets', urls });
    })
    .catch(() => {});
}

/** Whether the service worker serves this page (so a reload without a connection can draw it). */
export const shellReady = () => typeof navigator !== 'undefined' && !!navigator.serviceWorker?.controller;
