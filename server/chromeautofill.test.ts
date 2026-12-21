// AutoFill in the person's Chrome, the extension's side (chrome-extension/extension/autofill/, docs/passwords.md
// "AutoFill in Chrome"): the step machine (steps.js) and the service worker (worker.js) as plain modules, and the page
// detection and sending (detect.js) in a real headless Chrome on copies of Google's, Microsoft's, GitHub's and Amazon's
// sign-in steps and a split 6-box code page (chrome-extension/test/fixtures.mjs). The values are fake.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(import.meta.dirname, '../chrome-extension/extension/autofill');
const steps = await import(new URL('../chrome-extension/extension/autofill/steps.js', import.meta.url).href);
const worker = await import(new URL('../chrome-extension/extension/autofill/worker.js', import.meta.url).href);
const { startFixtures } = await import(new URL('../chrome-extension/test/fixtures.mjs', import.meta.url).href);
const { chromeBin, withChrome } = await import('./testchrome.ts');
const { until } = await import('./testuntil.ts');

type Flow = ReturnType<typeof steps.start>;
const T0 = 1_900_000_000_000;
const row = (over: Record<string, unknown> = {}) => ({ vault: 'everyday', id: 'a'.repeat(26), title: 'Google', user: 'erin@example.com', site: 'google.com', vaultName: 'Everyday', otp: true, siteKey: 'google.com', ...over });

/** Runs `pages` (kind per page, after a fill each) through decide/stepped like the worker does; returns what it did. */
function run(first: string, pages: Array<Record<string, unknown>>, r = row(), opts: { host?: string; gap?: number } = {}) {
  const host = opts.host ?? 'accounts.google.com';
  let now = T0;
  let f: Flow | null = steps.start(r, { kind: first, host, now, auto: true });
  f = steps.stepped(f, first, 'clicked', now);
  const did: string[] = [];
  for (const p of pages) {
    now += opts.gap ?? 7000;
    const d = steps.decide(f, { host, top: true, account: '', authenticator: false, ...p }, now);
    did.push(d.do === 'fill' ? `fill:${d.want}` : d.do);
    if (d.do === 'fill') f = steps.stepped(f, p.kind as string, 'clicked', now);
    else if (d.do === 'stuck' || d.do === 'end') break;
  }
  return did;
}

test('the step machine: Google email → password → authenticator code', () => {
  assert.deepEqual(run('username', [{ kind: 'password', account: 'erin@example.com' }, { kind: 'otp', authenticator: true }, { kind: null }]), ['fill:password', 'fill:code', 'wait']);
  // The page shows another account than the one picked: stop.
  assert.deepEqual(run('username', [{ kind: 'password', account: 'someone@example.com' }]), ['stuck']);
  // A code by SMS is never filled by itself.
  assert.deepEqual(run('username', [{ kind: 'password' }, { kind: 'otp', authenticator: false }]), ['fill:password', 'stuck']);
  // No code in Dreamshift for this login: the person enters it.
  assert.deepEqual(run('username', [{ kind: 'password' }, { kind: 'otp', authenticator: true }], row({ otp: false })), ['fill:password', 'stuck']);
});

test('the step machine: Microsoft email → password → "Stay signed in?" (nothing to fill: waits, never clicks)', () => {
  assert.deepEqual(run('username', [{ kind: 'password', account: 'erin@example.com' }, { kind: null }, { kind: null }], row({ otp: false, siteKey: 'microsoftonline.com' }), { host: 'login.microsoftonline.com' }), ['fill:password', 'wait', 'wait']);
});

test('the step machine: GitHub login + two-factor app code; Amazon email → password', () => {
  assert.deepEqual(run('login', [{ kind: 'otp', authenticator: true }], row({ siteKey: 'github.com' }), { host: 'github.com' }), ['fill:code']);
  assert.deepEqual(run('username', [{ kind: 'password', account: 'erin@example.com' }], row({ siteKey: 'amazon.com', otp: false }), { host: 'www.amazon.com' }), ['fill:password']);
});

test('the step machine stops: a refused step, another site, a sign-up page, the time, the person; only the top frame goes on', () => {
  // The same step again right after the click: wait and look again; later: refused.
  let f: Flow = steps.stepped(steps.start(row(), { kind: 'username', host: 'accounts.google.com', now: T0, auto: true }), 'username', 'clicked', T0);
  f = steps.stepped(f, 'password', 'clicked', T0 + 1000);
  assert.deepEqual(steps.decide(f, { kind: 'password', host: 'accounts.google.com', top: true }, T0 + 2000), { do: 'wait', again: 2500 });
  assert.equal(steps.decide(f, { kind: 'password', host: 'accounts.google.com', top: true }, T0 + 9000).do, 'stuck');
  assert.equal(steps.decide(f, { kind: 'username', host: 'accounts.google.com', top: true }, T0 + 9000).do, 'stuck', 'back to the first step');
  assert.equal(steps.decide(f, { kind: 'otp', host: 'evil.example', top: true, authenticator: true }, T0 + 9000).do, 'end', 'another site');
  assert.equal(steps.decide(f, { kind: 'otp', host: 'myaccount.google.com', top: true, authenticator: true }, T0 + 9000).do, 'fill', 'a subdomain of the same site');
  assert.equal(steps.decide(f, { kind: 'signup', host: 'accounts.google.com', top: true }, T0 + 9000).do, 'end');
  assert.equal(steps.decide(f, { kind: 'otp', host: 'accounts.google.com', top: false, authenticator: true }, T0 + 9000).do, 'prompt', 'a frame gets the prompt');
  assert.equal(steps.decide(f, { kind: 'otp', host: 'accounts.google.com', top: true, authenticator: true }, T0 + steps.FLOW_MS + 1).do, 'end', '2 minutes');
  assert.equal(steps.decide({ ...f, auto: false }, { kind: 'otp', host: 'accounts.google.com', top: true }, T0 + 9000).do, 'prompt', 'the person stopped it, or fill only');
  // Not sent (another site's form, no button): the flow is no longer automatic.
  assert.equal(steps.stepped(f, 'password', 'elsewhere', T0).auto, false);
  // The last step shortens the flow.
  assert.ok(steps.stepped(f, 'otp', 'clicked', T0 + 10_000).until <= T0 + 30_000);
  // The login picked here stays first in this tab's list for 2 minutes.
  const rows = [{ vault: 'v', id: 'x' }, { vault: 'everyday', id: 'a'.repeat(26) }];
  assert.equal(steps.rankRows(rows, f, 'accounts.google.com', T0 + 1000)[0].id, 'a'.repeat(26));
  assert.equal(steps.rankRows(rows, f, 'accounts.google.com', T0 + steps.REMEMBER_MS + 1)[0].id, 'x');
  assert.equal(steps.onSite('accounts.google.com.', 'google.com'), true);
  assert.equal(steps.onSite('google.com.evil.example', 'google.com'), false);
});

/** The desktop app as the worker sees it: hello/session/list/fill over fetch (text/plain JSON). */
function fakeApp(o: { rows?: Record<string, unknown>[]; autoSignIn?: boolean; values?: Record<string, unknown> } = {}) {
  const calls: { op: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = async (url: string, init: { body: string; headers: Record<string, string> }) => {
    const op = url.split('/').pop()!;
    const body = JSON.parse(init.body);
    calls.push({ op, body });
    assert.equal(init.headers['content-type'], 'text/plain', 'a simple request: no preflight');
    const reply = (status: number, v: unknown) => new Response(JSON.stringify(v), { status });
    if (op === 'hello') return reply(200, { nonce: 'n'.repeat(32) });
    if (op === 'session') return body.proof === (await worker.autofillProof('tok', 'n'.repeat(32), '127.0.0.1:40999')) ? reply(200, { sid: 's1' }) : reply(403, { error: 'no' });
    if (body.sid !== 's1') return reply(401, { error: 'No session.' });
    if (op === 'list') return reply(200, { site: 'google.com', autoSignIn: o.autoSignIn ?? true, rows: o.rows ?? [{ ...row(), suggested: true, noAuto: false }] });
    if (op === 'fill') return reply(200, { values: o.values ?? { account: 'erin@example.com', username: 'erin@example.com' }, account: 'erin@example.com' });
    return reply(404, {});
  };
  const mem: Record<string, unknown> = {};
  const storage = { get: async (k: string) => ({ [k]: mem[k] }), set: async (v: Record<string, unknown>) => void Object.assign(mem, v), remove: async (ks: string[]) => ks.forEach((k) => delete mem[k]) };
  return { calls, fetchImpl, storage, mem };
}
const cfg = () => ({ server: 'ws://127.0.0.1:40999/chromebridge/v2', token: 'tok' });
const sender = (url: string, frameId = 0) => ({ tab: { id: 7 }, url, frameId });

test('the service worker: prompt, pick (one yes in the app), the flow of the tab, fill only when switched off', async () => {
  assert.equal(worker.unlockerBase('ws://127.0.0.1:40999/chromebridge/v2'), 'http://127.0.0.1:40999/autofill/v1');
  assert.equal(worker.unlockerBase('wss://server.example/chromebridge'), '', 'no desktop app on this path');
  let now = T0;
  const app = fakeApp();
  const w = worker.createAutofill({ getCfg: cfg, now: () => now, fetchImpl: app.fetchImpl, storage: app.storage });
  const p = await w.onMessage({ op: 'page', kind: 'username', account: '', authenticator: false }, sender('https://accounts.google.com/v3/signin/identifier'));
  assert.equal(p.act, 'prompt');
  assert.equal(p.rows.length, 1);
  assert.deepEqual(app.calls.map((c) => c.op), ['hello', 'session', 'list']);
  const picked = await w.onMessage({ op: 'pick', vault: 'everyday', id: 'a'.repeat(26), kind: 'username' }, sender('https://accounts.google.com/v3/signin/identifier'));
  assert.equal(picked.act, 'fill');
  assert.equal(picked.submit, true);
  assert.equal(picked.values.username, 'erin@example.com');
  assert.deepEqual(app.calls.at(-1)!.body, { url: 'https://accounts.google.com/v3/signin/identifier', vault: 'everyday', id: 'a'.repeat(26), want: 'username', picked: true, sid: 's1' });
  await w.onMessage({ op: 'did', kind: 'username', sent: 'clicked' }, sender('https://accounts.google.com/v3/signin/identifier'));
  now += 7000;
  const next = await w.onMessage({ op: 'page', kind: 'password', account: 'erin@example.com' }, sender('https://accounts.google.com/v3/signin/challenge/pwd'));
  assert.equal(next.act, 'fill');
  assert.equal(app.calls.at(-1)!.body.want, 'password');
  assert.equal(app.calls.at(-1)!.body.picked, undefined, 'an automatic step is never a pick');
  // The person typed: the flow stops, the next page offers the prompt again.
  await w.onMessage({ op: 'stop' }, sender('https://accounts.google.com/x'));
  now += 7000;
  assert.equal((await w.onMessage({ op: 'page', kind: 'otp', authenticator: true }, sender('https://accounts.google.com/x'))).act, 'prompt');
  // A frame never goes on by itself.
  const fr = await w.onMessage({ op: 'pick', vault: 'everyday', id: 'a'.repeat(26), kind: 'username' }, sender('https://accounts.google.com/x', 3));
  assert.equal(fr.submit, false);
  // A tab without a sender URL or tab: nothing.
  assert.equal(await w.onMessage({ op: 'page', kind: 'login' }, { frameId: 0 }), null);

  // The setting off, or the login's own switch: fill only, no flow.
  for (const o of [{ autoSignIn: false }, { rows: [{ ...row(), suggested: true, noAuto: true }] }]) {
    const a = fakeApp(o);
    const w2 = worker.createAutofill({ getCfg: cfg, now: () => now, fetchImpl: a.fetchImpl, storage: a.storage });
    const r = await w2.onMessage({ op: 'pick', vault: 'everyday', id: 'a'.repeat(26), kind: 'username' }, sender('https://accounts.google.com/'));
    assert.equal(r.submit, false);
    assert.equal(r.flow, false);
  }
  // Sign-up and change-password pages: never a prompt.
  for (const kind of ['signup', 'change']) assert.equal((await w.onMessage({ op: 'page', kind }, sender('https://accounts.google.com/signup'))).act, 'none');
  // A code page offers only logins with a code.
  const noCode = fakeApp({ rows: [{ ...row({ otp: false }), suggested: true }] });
  const w3 = worker.createAutofill({ getCfg: cfg, now: () => now, fetchImpl: noCode.fetchImpl, storage: noCode.storage });
  assert.equal((await w3.onMessage({ op: 'page', kind: 'otp', authenticator: true }, sender('https://accounts.google.com/'))).act, 'none');
  // No desktop app: a pick says what to do.
  const w4 = worker.createAutofill({ getCfg: () => ({ server: 'wss://server.example/chromebridge', token: 't' }), now: () => now, fetchImpl: app.fetchImpl, storage: fakeApp().storage });
  const none = await w4.onMessage({ op: 'pick', vault: 'everyday', id: 'a'.repeat(26), kind: 'username' }, sender('https://accounts.google.com/'));
  assert.equal(none.act, 'notice');
  assert.match(none.detail, /desktop app/);
});

/** detect.js in a page: scan results the test can read, plus fill and send. */
const SCAN = `(() => { const s = __dsAf.scan(document); return { kind: s.kind, user: s.user?.name || s.user?.id || null, pass: s.pass?.name || null, otp: s.otp.map((e) => e.name || e.id), split: s.split, authenticator: s.authenticator, account: s.account } })()`;

test('detection and sending in a real Chrome: Google, Microsoft, GitHub, Amazon, a split code, and the pages that get nothing', { skip: !chromeBin && 'needs Chrome' }, async () => {
  const fx = await startFixtures();
  const src = ['detect.js'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  try {
    await withChrome([], async ({ cdp, mux }) => {
      fx.sent.length = 0;
      fx.clicks.length = 0;
      const { targetId } = await cdp.call<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
      const page = { call: <T = unknown>(m: string, p: Record<string, unknown> = {}) => cdp.call<T>(m, p, sessionId) };
      await page.call('Page.enable');
      await page.call('Page.addScriptToEvaluateOnNewDocument', { source: src });
      const ev = async <T = unknown>(expr: string): Promise<T> => {
        const r = await page.call<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      };
      const go = async (p: string) => {
        await page.call('Page.navigate', { url: `http://127.0.0.1:${fx.port}${p}` });
        await until(`page ${p}`, async () => (await ev<string>('document.readyState').catch(() => '')) === 'complete' && (await ev<boolean>('!!globalThis.__dsAf').catch(() => false)));
      };
      type Scan = { kind: string | null; user: string | null; pass: string | null; otp: string[]; split: boolean; authenticator: boolean; account: string };
      const scan = () => ev<Scan>(SCAN);
      const kindIs = (k: string | null, what: string) => until(what, async () => (await scan()).kind === k);
      /** What content.js does for one step: the values into the fields, then the step sent. */
      const fill = (v: Record<string, string>, site: string) =>
        ev<string>(`(async () => { const s = __dsAf.scan(document); let f;
          if (s.kind === 'login') { __dsAf.put(s.user, ${JSON.stringify(v.username ?? '')}); __dsAf.put(s.pass, ${JSON.stringify(v.password ?? '')}); f = s.pass }
          else if (s.kind === 'password') { __dsAf.put(s.pass, ${JSON.stringify(v.password ?? '')}); f = s.pass }
          else if (s.kind === 'username') { __dsAf.put(s.user, ${JSON.stringify(v.username ?? '')}); f = s.user }
          else if (s.kind === 'otp') { __dsAf.putCode(s.otp, ${JSON.stringify(v.code ?? '')}); f = s.otp[s.otp.length - 1] }
          return f ? __dsAf.send(f, ${JSON.stringify(site)}) : 'nothing' })()`);
      const sentOf = (site: string) => fx.sent.filter((x: { site: string }) => x.site === site || x.site === '127.0.0.1').map((x: { what: string; value: string }) => `${x.what}=${x.value}`);

      // Google: the email step has a hidden password field (never a "login" page); Next, not "Create account".
      await go('/google/');
      let s = await scan();
      assert.equal(s.kind, 'username');
      assert.equal(s.user, 'identifier');
      assert.equal(await fill({ username: 'erin@example.com' }, '127.0.0.1'), 'clicked');
      await kindIs('password', 'Google password step');
      s = await scan();
      assert.equal(s.account, 'erin@example.com', 'the account chip');
      assert.equal(await fill({ password: 'pw-google-1' }, '127.0.0.1'), 'clicked');
      await kindIs('otp', 'Google code step');
      s = await scan();
      assert.deepEqual(s.otp, ['totpPin']);
      assert.equal(s.authenticator, true, 'Google Authenticator');
      assert.equal(await fill({ code: '123456' }, '127.0.0.1'), 'clicked');
      await until('Google done', async () => ev<boolean>('!!document.getElementById("done")'));
      assert.deepEqual(sentOf('127.0.0.1'), ['username=erin@example.com', 'password=pw-google-1', 'code=123456']);
      assert.ok(!fx.clicks.some((c: { text: string }) => /forgot|create|another/i.test(c.text)), JSON.stringify(fx.clicks));

      // Microsoft: email, password, then "Stay signed in?" is nothing to fill and no button there is ours.
      fx.sent.length = 0;
      fx.clicks.length = 0;
      await go('/microsoft/');
      assert.equal((await scan()).kind, 'username');
      assert.equal(await fill({ username: 'erin@example.com' }, '127.0.0.1'), 'clicked');
      await kindIs('password', 'Microsoft password step');
      assert.equal((await scan()).account, 'erin@example.com');
      assert.equal(await fill({ password: 'pw-ms-1' }, '127.0.0.1'), 'clicked');
      await until('Stay signed in?', async () => ev<boolean>('document.getElementById("app").dataset.step === "kmsi"'));
      assert.equal((await scan()).kind, null);
      assert.equal(await ev<boolean>(`(() => { const yes = document.getElementById('idSIButton9'); const no = document.getElementById('idBtn_Back'); return __dsAf.refused(yes) && __dsAf.refused(no) })()`), true, 'Yes and No are never ours to click');
      assert.deepEqual(sentOf('127.0.0.1'), ['username=erin@example.com', 'password=pw-ms-1']);
      assert.ok(!fx.clicks.some((c: { text: string }) => /^(Yes|No)$/.test(c.text)));

      // GitHub: username and password together (a real POST), then the app code (not the passkey or SMS link).
      fx.sent.length = 0;
      await go('/github/login');
      s = await scan();
      assert.deepEqual([s.kind, s.user, s.pass], ['login', 'login', 'password']);
      assert.equal(await fill({ username: 'erin', password: 'pw-gh-1' }, '127.0.0.1'), 'clicked');
      await until('GitHub two-factor', async () => (await ev<string>('location.pathname').catch(() => '')) === '/github/sessions/two-factor/app');
      await kindIs('otp', 'GitHub code');
      s = await scan();
      assert.equal(s.authenticator, true, 'two-factor authenticator (TOTP) app');
      assert.equal(await fill({ code: '654321' }, '127.0.0.1'), 'clicked');
      await until('GitHub done', async () => fx.sent.some((x: { what: string }) => x.what === 'code'));
      assert.deepEqual(sentOf('github'), ['login=erin', 'password=pw-gh-1', 'code=654321']);

      // Amazon: email → POST → password page that names the account.
      fx.sent.length = 0;
      await go('/amazon/ap/signin');
      assert.equal((await scan()).kind, 'username');
      assert.equal(await fill({ username: 'erin@example.com' }, '127.0.0.1'), 'clicked');
      await kindIs('password', 'Amazon password page');
      assert.equal((await scan()).account, 'erin@example.com');
      assert.equal(await fill({ password: 'pw-amzn-1' }, '127.0.0.1'), 'clicked');
      await until('Amazon done', async () => fx.sent.some((x: { what: string }) => x.what === 'password'));
      assert.deepEqual(sentOf('amazon'), ['username=erin@example.com', 'password=pw-amzn-1']);

      // One box per digit: an authenticator code goes in box by box; an SMS code page is no authenticator page.
      fx.sent.length = 0;
      await go('/split/');
      s = await scan();
      assert.equal(s.kind, 'otp');
      assert.equal(s.split, true);
      assert.equal(s.otp.length, 6);
      assert.equal(s.authenticator, true);
      assert.equal(await fill({ code: '908172' }, '127.0.0.1'), 'clicked');
      await until('split code sent', async () => fx.sent.some((x: { what: string }) => x.what === 'code'));
      assert.deepEqual(sentOf('split'), ['code=908172']);
      await go('/sms/');
      s = await scan();
      assert.equal(s.kind, 'otp');
      assert.equal(s.authenticator, false, 'a code sent by SMS');

      // Never offered.
      await go('/signup/');
      assert.equal((await scan()).kind, 'signup');
      await go('/change/');
      assert.equal((await scan()).kind, 'change');
      await go('/newsletter/');
      assert.equal((await scan()).kind, null);
      // A sign-in inside a shadow root.
      await go('/shadow/');
      s = await scan();
      assert.deepEqual([s.kind, s.user, s.pass], ['login', 'username', 'pw']);

      // Sending: only https on the same site (or the person's own http address).
      assert.equal(await ev<boolean>('__dsAf.isOwnAddress("192.168.1.4") && __dsAf.isOwnAddress("localhost") && !__dsAf.isOwnAddress("8.8.8.8")'), true);
      await page.call('Target.closeTarget', { targetId }).catch(() => {});
      void mux;
    });
  } finally {
    await fx.close();
  }
});
