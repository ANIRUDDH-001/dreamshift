import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatEvent, Task } from './api.ts';
import type { Me } from './team.ts';
import { bootPlan, COPY_VERSION, copyTime, createSaver, dropCopyOnly, mayKeepCopy, staleCopyBuild, FIRST_WRITE_MS, MAX_AGE_MS, MAX_CHATS, MAX_EVENTS, readCopy, slimMe, touchChat, WRITE_EVERY_MS, type KV } from './offlinecache.ts';

function memKV() {
  const m = new Map<string, unknown>();
  const kv: KV & { m: Map<string, unknown> } = {
    m,
    get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined),
    put: async (k, v) => void m.set(k, structuredClone(v)),
    del: async (k) => void m.delete(k),
    clear: async () => m.clear(),
  };
  return kv;
}

/** Timers the test runs by hand. */
function clock(start = 1_000_000) {
  let now = start;
  const timers: { at: number; fn: () => void }[] = [];
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      const t = { at: now + ms, fn };
      timers.push(t);
      return t;
    },
    clearTimer: (t: unknown) => void timers.splice(timers.indexOf(t as (typeof timers)[number]), 1),
    pending: () => timers.length,
    /** Move the clock and run what is due (and wait for its writes). */
    async advance(ms: number) {
      now += ms;
      for (const t of timers.filter((x) => x.at <= now)) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
      // Let the writes it started finish (each store call is a few microtasks).
      for (let i = 0; i < 200; i++) await new Promise((r) => setImmediate(r));
    },
  };
}

const task = (id: string, extra: Partial<Task> = {}) => ({ id, title: id, createdAt: 1, updatedAt: 2, status: 'idle', ...extra }) as unknown as Task;
const ev = (id: string, at = 1) => ({ id, at, kind: 'agent', text: id }) as unknown as ChatEvent;
const alice: Me = { person: 'alice', name: 'Alice', multiplayer: true, admin: false, people: [{ id: 'alice', name: 'Alice', admin: false, avatar: 'data:image/png;base64,AAAA' }], cloudUrl: 'https://example.com' };
const bob: Me = { person: 'bob', name: 'Bob', multiplayer: true };

test('the saver writes the first copy after a second, then at most every 10 s, and the copy reads back', async () => {
  const kv = memKV();
  const c = clock();
  const chats = new Map<string, ChatEvent[]>([['t1', [ev('a'), ev('b')]]]);
  let saved = 0;
  const s = createSaver({ kv, chatOf: (id) => chats.get(id), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, onSaved: () => saved++ });
  s.opened('t1');
  s.list(alice, [task('t1'), task('t2')]);
  assert.equal(kv.m.size, 0);
  await c.advance(FIRST_WRITE_MS);
  assert.equal(saved, 1);
  const copy = await readCopy(kv, c.now());
  assert.ok(copy);
  assert.deepEqual(copy.tasks.map((t) => t.id), ['t1', 't2']);
  assert.deepEqual(copy.chats, [['t1', [ev('a'), ev('b')]]]);
  assert.equal(copy.savedAt, c.now());
  // Only the fields the lists need: never a picture, a cloud address or anything else of /api/me.
  assert.deepEqual(copy.me, { person: 'alice', name: 'Alice', multiplayer: true, admin: false, people: [{ id: 'alice', name: 'Alice', admin: false }] });

  // A change right after: waits for the 10 s since the last write.
  s.list(alice, [task('t1'), task('t2'), task('t3')]);
  await c.advance(5000);
  assert.equal(saved, 1);
  await c.advance(WRITE_EVERY_MS - 5000);
  assert.equal(saved, 2);
  assert.equal((await readCopy(kv, c.now()))!.tasks.length, 3);

  // Nothing changed: nothing written. A chat that changed alone is written (poke), and makes the copy newer.
  s.poke();
  await c.advance(WRITE_EVERY_MS);
  assert.equal(saved, 2);
  chats.set('t1', [ev('a'), ev('b'), ev('c')]);
  s.poke();
  await c.advance(WRITE_EVERY_MS);
  assert.equal(saved, 3);
  assert.equal((await readCopy(kv, c.now()))!.chats[0][1].length, 3);
  s.stop();
  assert.equal(c.pending(), 0);
});

test('only the last 20 chats opened, and only the newest events of each', async () => {
  const kv = memKV();
  const c = clock();
  const long = Array.from({ length: MAX_EVENTS + 50 }, (_, i) => ev(`e${i}`, i));
  const s = createSaver({ kv, chatOf: (id) => (id === 'big' ? long : [ev(id)]), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  s.opened('big');
  for (let i = 0; i < MAX_CHATS + 5; i++) s.opened(`c${i}`);
  s.list(alice, [task('x')]);
  await c.advance(FIRST_WRITE_MS);
  const copy = (await readCopy(kv, c.now()))!;
  assert.equal(copy.chats.length, MAX_CHATS);
  assert.equal(copy.chats[0][0], `c${MAX_CHATS + 4}`); // the newest first
  assert.ok(!copy.chats.some(([id]) => id === 'big' || id === 'c0'));
  // A chat that fell out of the list is gone from the store too.
  assert.ok(![...kv.m.keys()].some((k) => k === 'chat:c0' || k === 'chat:big'));
  s.opened('big');
  await c.advance(WRITE_EVERY_MS);
  const again = (await readCopy(kv, c.now()))!;
  assert.equal(again.chats[0][0], 'big');
  assert.equal(again.chats[0][1].length, MAX_EVENTS);
  assert.equal(again.chats[0][1].at(-1)!.id, `e${MAX_EVENTS + 49}`);
  assert.deepEqual(touchChat(['a', 'b', 'c'], 'b'), ['b', 'a', 'c']);
});

test('a new start goes on with the chats kept before, also those it has not loaded', async () => {
  const kv = memKV();
  const c = clock();
  const first = createSaver({ kv, chatOf: (id) => [ev(id)], now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  first.opened('a');
  first.opened('b');
  first.list(alice, [task('a'), task('b'), task('c')]);
  await c.advance(FIRST_WRITE_MS);
  first.stop();
  // A reload: only the chat opened now is loaded.
  const second = createSaver({ kv, chatOf: (id) => (id === 'c' ? [ev('c')] : undefined), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  second.opened('c');
  second.list(alice, [task('a'), task('b'), task('c')]);
  await c.advance(FIRST_WRITE_MS);
  const copy = (await readCopy(kv, c.now()))!;
  assert.deepEqual(copy.chats.map(([id]) => id), ['c', 'b', 'a']);
  assert.deepEqual(copy.chats[2][1], [ev('a')]);
});

test('another person on the same server: the copy of the one before is cleared before anything is written', async () => {
  const kv = memKV();
  const c = clock();
  const a = createSaver({ kv, chatOf: () => [ev('secret')], now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  a.opened('alice-task');
  a.list(alice, [task('alice-task')]);
  await c.advance(FIRST_WRITE_MS);
  assert.ok(kv.m.has('chat:alice-task'));
  // A new start of the app, now Bob.
  const b = createSaver({ kv, chatOf: () => [ev('bob')], now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  b.list(bob, [task('bob-task')]);
  await c.advance(FIRST_WRITE_MS);
  assert.ok(!kv.m.has('chat:alice-task'));
  const copy = (await readCopy(kv, c.now()))!;
  assert.equal(copy.me.person, 'bob');
  assert.deepEqual(copy.tasks.map((t) => t.id), ['bob-task']);
  assert.deepEqual(copy.chats, []);
  // Single-user (a computer's own service) is its own person.
  const single = createSaver({ kv, chatOf: () => undefined, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  single.list({ person: null, multiplayer: false }, [task('mine')]);
  await c.advance(FIRST_WRITE_MS);
  assert.equal((await readCopy(kv, c.now()))!.me.person, null);
  assert.ok(![...kv.m.values()].some((v) => JSON.stringify(v).includes('bob-task')));
});

test('a copy that is too old, of another version, broken or mixed between people is dropped, never shown in part', async () => {
  const c = clock();
  const make = async () => {
    const kv = memKV();
    const s = createSaver({ kv, chatOf: () => [ev('a')], now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
    s.opened('t1');
    s.list(alice, [task('t1')]);
    await c.advance(FIRST_WRITE_MS);
    return kv;
  };
  // Too old.
  let kv = await make();
  assert.equal(await readCopy(kv, c.now() + MAX_AGE_MS + 1), null);
  assert.equal(kv.m.size, 0);
  // Another version.
  kv = await make();
  kv.m.set('last', { ...(kv.m.get('last') as object), v: COPY_VERSION + 1 });
  assert.equal(await readCopy(kv, c.now()), null);
  assert.equal(kv.m.size, 0);
  // A broken list.
  kv = await make();
  kv.m.set('list', { ...(kv.m.get('list') as object), tasks: [{ nope: 1 }] });
  assert.equal(await readCopy(kv, c.now()), null);
  assert.equal(kv.m.size, 0);
  // The list of another person than `last` says.
  kv = await make();
  kv.m.set('last', { ...(kv.m.get('last') as object), person: 'p:bob' });
  assert.equal(await readCopy(kv, c.now()), null);
  // A chat record of another person is left out.
  kv = await make();
  kv.m.set('chat:t1', { ...(kv.m.get('chat:t1') as object), person: 'p:bob' });
  assert.deepEqual((await readCopy(kv, c.now()))!.chats, []);
  // Nothing saved: no copy, nothing to drop.
  assert.equal(await readCopy(memKV(), c.now()), null);
  // A store that fails: no copy, the app starts as before.
  const failing: KV = { get: async () => Promise.reject(new Error('no')), put: async () => {}, del: async () => {}, clear: async () => {} };
  assert.equal(await readCopy(failing, c.now()), null);
});

test('a failing store never stops the app', async () => {
  const c = clock();
  const kv: KV = { get: async () => undefined, put: async () => Promise.reject(new Error('quota')), del: async () => {}, clear: async () => {} };
  let saved = 0;
  const s = createSaver({ kv, chatOf: () => undefined, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, onSaved: () => saved++ });
  s.list(alice, [task('t')]);
  await c.advance(FIRST_WRITE_MS);
  assert.equal(saved, 0);
});

test('the start shows the copy only when the server is away, and clears it when signed out', () => {
  assert.equal(bootPlan({ me: 'net', tasks: 'net' }, false), 'copy');
  assert.equal(bootPlan({ me: 502, tasks: 502 }, false), 'copy');
  assert.equal(bootPlan({ me: 200, tasks: 'net' }, false), 'copy');
  assert.equal(bootPlan({}, true), 'copy'); // no answer within a few seconds
  assert.equal(bootPlan({ me: 401 }, false), 'clear');
  assert.equal(bootPlan({ me: 'net', tasks: 403 }, false), 'clear');
  // The server answered (an old one without the route, a page that is not JSON): the app as before.
  assert.equal(bootPlan({ me: 404, tasks: 200 }, false), 'none');
  assert.equal(bootPlan({ me: 200, tasks: 200 }, false), 'none');
  // Both answered 200 (also a page that is not JSON) before the wait ran out: the wait never turns it into the copy.
  assert.equal(bootPlan({ me: 200, tasks: 200 }, true), 'none');
  assert.equal(bootPlan({ me: 200 }, true), 'copy');
});

test('right after a reconnect the copy is not written back with a fresh time until both live loads landed', () => {
  const live = { connected: true, showingCopy: false, loaded: true, me: { person: null }, liveMe: true, liveTasks: true };
  assert.equal(mayKeepCopy(live), true);
  assert.equal(mayKeepCopy({ ...live, liveTasks: false }), false); // the list shown is still the copy's
  assert.equal(mayKeepCopy({ ...live, liveMe: false }), false);
  assert.equal(mayKeepCopy({ ...live, showingCopy: true }), false);
  assert.equal(mayKeepCopy({ ...live, connected: false }), false);
  assert.equal(mayKeepCopy({ ...live, me: null }), false);
});

test('a page from the copy of an older build reloads once, live, for the server\'s build', () => {
  assert.equal(staleCopyBuild('aaaa', 'bbbb', false), true);
  assert.equal(staleCopyBuild('aaaa', 'bbbb', true), false); // reloaded for it already: never a loop
  assert.equal(staleCopyBuild('aaaa', 'aaaa', false), false);
  assert.equal(staleCopyBuild(null, 'bbbb', false), false); // a page from the network
  assert.equal(staleCopyBuild('aaaa', '0', false), false); // the server has no build yet
  assert.equal(staleCopyBuild('aaaa', null, false), false);
});

test('the first live load drops the tasks only the copy had, also archived ones and another person\'s', () => {
  const list = [{ id: 'a' }, { id: 'gone' }, { id: 'new' }];
  const out = dropCopyOnly(list, [{ id: 'a' }], new Set(['a', 'gone']));
  assert.deepEqual(out.map((t) => t.id), ['a', 'new']);
  assert.equal(dropCopyOnly(list, [], new Set()), list);
  assert.equal(dropCopyOnly(list, list, new Set(['a'])), list);
});

test('the copy time: the time today, the weekday within a week, else the date', () => {
  const now = new Date(2026, 11, 22, 18, 0).getTime();
  assert.match(copyTime(new Date(2026, 11, 22, 17, 17).getTime(), now, 'en-GB'), /^17:17$/);
  assert.match(copyTime(new Date(2026, 11, 20, 9, 5).getTime(), now, 'en-GB'), /^Sun 09:05$/);
  assert.match(copyTime(new Date(2026, 10, 2, 9, 5).getTime(), now, 'en-GB'), /^2 Nov 09:05$/);
  assert.deepEqual(slimMe({ person: null, multiplayer: false }), { person: null, multiplayer: false });
});
