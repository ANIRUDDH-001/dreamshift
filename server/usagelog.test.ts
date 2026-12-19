// The usage ledger: one row per API response (the biggest output of a message id wins while the row waits; a later
// part with the same usage adds no row), the list-price cost, the summary per person, kind and category, and the
// classifier's answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-usagelog-'));
process.env.TASKDESK_DATA = dir;
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const u = await import('./usagelog.ts');

const msg = (id: string, o: number, extra: Record<string, unknown> = {}) => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: o, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 100_000, cache_creation: { ephemeral_1h_input_tokens: 0 } } },
  ...extra,
});

test('one row per message id, the largest output wins; subagents get their own kind', () => {
  u.observeUsage({ task: 'aaaaaaaa', person: 'bob', kind: 'task' }, msg('m1', 5));
  u.observeUsage({ task: 'aaaaaaaa', person: 'bob', kind: 'task' }, msg('m1', 50));
  u.observeUsage({ task: 'aaaaaaaa', person: 'bob', kind: 'task' }, msg('m1', 20));
  u.observeUsage({ task: 'aaaaaaaa', person: 'bob', kind: 'workflow' }, msg('m2', 1, { parent_tool_use_id: 'tool1' }));
  u.observeUsage({ task: 'aaaaaaaa', kind: 'task' }, { type: 'result' });
  u.observeUsage({ task: 'aaaaaaaa', kind: 'task' }, { type: 'assistant', message: { id: 'x', model: '<synthetic>', usage: {} } });
  const rows = u.loadRows(Date.now() - 60_000);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.k === 'task')?.o, 50);
  assert.equal(rows.find((r) => r.k === 'subagent')?.p, 'bob');
});

test('a reattached Codex workflow only adds missing responses, on the day each ran', () => {
  const midnight = Date.parse('2026-01-15T00:00:00Z');
  const ctx = { task: 'job-1', person: 'sam', kind: 'workflow' } as const;
  const first = { at: midnight - 1000, id: 'a', model: 'gpt-test', input: 60, cached: 30, written: 10, output: 8 };
  const next = { ...first, at: midnight + 1000, id: 'b' };
  u.recordCodexUsage(ctx, 'thread', 'turn', [first], { metered: true });
  u.flushUsage();
  u.recordCodexUsage(ctx, 'thread', 'turn', [first, next], { metered: true, replay: true });
  const rows = u.loadRows(first.at, next.at);
  assert.deepEqual(rows.map(r => [r.t, r.k, u.paidPerUse(r)]), [[first.at, 'workflow', true], [next.at, 'workflow', true]]);
  assert.equal(u.paidPerUse({ m: first.model, v: 'codex' }), false);
});

test('Antigravity prompt totals keep the owner and stay out of per-call usage', () => {
  const from = Date.now() - 60_000;
  u.observeAntigravityTurn('bob', 120);
  u.observeAntigravityTurn('bob', 120);
  u.observeAntigravityTurn('alice', 23, 'chat', 'gemini-4-carbon-high');
  assert.ok(u.loadLedgerRows(from).some((r) => 'antigravityTokens' in r && r.am === 'gemini-4-carbon-high'));
  for (const invalid of [undefined, '120', -1, 0, 1.5, Infinity]) u.observeAntigravityTurn('bob', invalid);

  const readTurns = () => u.loadLedgerRows(from)
    .filter((r) => 'antigravityTokens' in r)
    .map((r) => [r.p, r.antigravityTokens]);
  assert.deepEqual(readTurns(), [['bob', 120], ['bob', 120], ['alice', 23]]);
  assert.deepEqual(readTurns(), [['bob', 120], ['bob', 120], ['alice', 23]], 'reading again does not add another turn');
  assert.equal(u.loadRows(from).length, 2, 'only the two model calls recorded above');
});

test('reading Usage mid-response still counts the message once', () => {
  const ctx = { task: 'streaming', kind: 'task' } as const;
  const from = Date.now() - 60_000;
  const outputs = () => u.loadRows(from).filter(r => r.task === ctx.task).map(r => r.o);
  u.observeUsage(ctx, msg('split', 5));
  assert.deepEqual(outputs(), [5]);
  u.observeUsage(ctx, msg('split', 50));
  assert.deepEqual(outputs(), [50]);
  u.flushUsage();
  assert.deepEqual(outputs(), [50]);
});

test('a stop right after a response keeps its row (#2734)', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-usagelog-exit-'));
  try {
    // A process of its own: the row is still in the 20 s wait when it exits, as when the service stops right away.
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      const u = await import('./usagelog.ts');
      u.observeUsage({ task: 'stopped', kind: 'task' }, ${JSON.stringify(msg('msg_stop', 42))});
      process.exit(0);
    `], { cwd: import.meta.dirname, env: { ...process.env, TASKDESK_DATA: data }, timeout: 30_000 });
    const lines = fs.readdirSync(path.join(data, 'usage')).flatMap((f) => fs.readFileSync(path.join(data, 'usage', f), 'utf8').split('\n').filter(Boolean));
    assert.deepEqual(lines.map((l) => [JSON.parse(l).task, JSON.parse(l).o]), [['stopped', 42]]);
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
});

// Claude Code sends one message per content block of a response, each with the same usage (the response's whole input
// and cache), and the next block can come minutes later (a long tool input): after 20 s of quiet the row is written,
// and a later block of the same response must not start a second one.
test('a part of a response that comes after its row was written is the same call: no second row', (t) => {
  const start = Date.parse('2026-03-10T09:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const ctx = { task: 'late-part', kind: 'task' } as const;
  const rows = () => u.loadRows(start - 60_000).filter((r) => r.task === ctx.task).map((r) => r.o);
  const lines = () => fs.readFileSync(path.join(dir, 'usage', `${new Date(start).toISOString().slice(0, 10)}.jsonl`), 'utf8').split('\n').filter((l) => l.includes(ctx.task)).length;
  u.observeUsage(ctx, msg('msg_late', 300));
  t.mock.timers.tick(35_000);
  u.flushUsage(false);
  assert.equal(lines(), 1, 'written after 20 s of quiet');
  u.observeUsage(ctx, msg('msg_late', 300));
  t.mock.timers.tick(30_000);
  u.flushUsage(false);
  t.mock.timers.tick(10 * 60_000);
  u.observeUsage(ctx, msg('msg_late', 300));
  u.flushUsage();
  assert.equal(lines(), 1);
  assert.deepEqual(rows(), [300]);
  assert.equal(u.summarize(u.loadRows(start - 60_000).filter((r) => r.task === ctx.task), { from: start - 60_000, to: Date.now() }).total.calls, 1);
});

test('list-price cost: Opus 5.5 cache read + write + output; a model no list names costs nothing', () => {
  const r = { m: 'claude-opus-5-5', i: 0, o: 1e6, cr: 1e6, cw: 1e6, c1: 0 };
  assert.equal(Math.round(u.costOf(r) * 100) / 100, 20 + 0.2 + 5);
  assert.equal(u.costOf({ ...r, c1: 1e6 }), 20 + 0.2 + 8);
  assert.equal(u.costOf({ ...r, m: 'moonshotai/kimi-k3.1-pro' }), 0);
  assert.equal(u.family('claude-sonnet-5-5'), 'Sonnet');
});

test('summary: shares per person, kind and category, top items with a reason, big-context share', () => {
  const t = Date.parse('2026-12-01T10:00:00Z');
  const big = { m: 'claude-opus-5-5', i: 0, o: 1000, cr: 500_000, cw: 0 };
  const rows: import('./usagelog.ts').UsageRow[] = [
    { t, p: 'bob', task: 'aaaaaaaa', k: 'task', ...big },
    { t, p: 'bob', task: 'aaaaaaaa', k: 'subagent', m: 'claude-sonnet-5-5', i: 0, o: 100, cr: 20_000, cw: 0 },
    { t, p: 'alice', task: 'bbbbbbbb', k: 'workflow', m: 'claude-sonnet-5-5', i: 0, o: 100, cr: 30_000, cw: 0 },
    { t, p: 'alice', s: 'sess1', k: 'outside', ...big },
  ];
  const s = u.summarize(rows, { from: t - 86_400_000, to: t + 1000, now: t + 1000, category: (id) => (id === 'aaaaaaaa' ? 'coding' : undefined), title: (id) => ({ aaaaaaaa: 'Build it' })[id] });
  assert.equal(s.total.calls, 4);
  assert.deepEqual(s.people.map((p) => p.id).sort(), ['alice', 'bob']);
  assert.ok(Math.abs(s.people.reduce((a, p) => a + p.share, 0) - 1) < 1e-9);
  assert.equal(s.kinds.find((k) => k.id === 'outside')?.label, 'Outside Dreamshift');
  assert.ok(s.categories.find((c) => c.id === 'coding')!.share > 0.4);
  assert.ok(s.categories.some((c) => c.id === 'unsorted'));
  assert.equal(s.top[0].title, 'Build it');
  assert.match(s.top[0].why, /big context|Opus/);
  assert.equal(s.stats.over400kCalls, 0.5);
  assert.ok(s.stats.opusShare > 0.9);
  assert.equal(s.change, null);
});

test('what the cost paid for (parts) and the night share (00:00–07:00 local)', () => {
  // Local times, so the night window means the same wherever the test runs.
  const at = (h: number) => new Date(2026, 11, 1, h, 0, 0).getTime();
  const rows: import('./usagelog.ts').UsageRow[] = [
    { t: at(11), p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'claude-opus-5-5', i: 1e6, o: 0, cr: 0, cw: 0 },
    { t: at(3), p: 'bob', task: 'aaaaaaaa', k: 'workflow', m: 'claude-opus-5-5', i: 0, o: 1e6, cr: 1e6, cw: 0 },
  ];
  const s = u.summarize(rows, { from: at(0) - 86_400_000, to: at(23) + 1000, now: at(23) + 1000 });
  assert.equal(s.stats.parts.input, 4); // 1M input at $4/M (Opus 5.5)
  assert.equal(s.stats.parts.output, 20); // 1M output at $20/M
  assert.equal(s.stats.parts.cacheRead, 0.2); // 1M cache read at $0.2/M
  assert.equal(s.stats.parts.cacheWrite, 0);
  const parts = s.stats.parts;
  assert.ok(Math.abs(parts.input + parts.output + parts.cacheRead + parts.cacheWrite - s.total.cost) < 1e-9, 'the parts add up to the total');
  assert.ok(Math.abs(s.stats.night - 20.2 / 24.2) < 1e-9, 'the 03:00 call is the night share');
  assert.deepEqual(u.costPartsOf({ m: 'moonshotai/kimi-k3.1-pro', i: 1e6, o: 1e6, cr: 1e6, cw: 1e6 }), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
});

test('the night share is 00:00-07:00 where each person is, when their zone is known', () => {
  // 00:30 in Lagos (23:30 UTC) is night there; 07:30 in Lagos (06:30 UTC) is not.
  assert.equal(u.isNight(Date.parse('2026-12-13T23:30:00Z'), 'Africa/Lagos'), true);
  assert.equal(u.isNight(Date.parse('2026-12-14T06:30:00Z'), 'Africa/Lagos'), false);
  assert.equal(u.isNight(Date.parse('2026-12-14T06:30:00Z'), 'America/Los_Angeles'), false, '22:30 the evening before');
  const t = Date.parse('2026-12-14T06:30:00Z'); // 07:30 in Lagos, 22:30 in Los Angeles, 15:30 in Tokyo
  const rows: import('./usagelog.ts').UsageRow[] = [
    { t, p: 'ada', task: 'aaaaaaaa', k: 'workflow', m: 'claude-opus-5-5', i: 0, o: 1e6, cr: 0, cw: 0 },
    { t: t - 3 * 3_600_000, p: 'kim', task: 'bbbbbbbb', k: 'workflow', m: 'claude-opus-5-5', i: 0, o: 1e6, cr: 0, cw: 0 },
  ];
  const zones: Record<string, string> = { ada: 'Africa/Lagos', kim: 'Asia/Tokyo' };
  const s = u.summarize(rows, { from: t - 86_400_000, to: t + 1000, now: t + 1000, zoneOf: (p) => zones[p] });
  // ada's call is at 07:30 her time (day), kim's at 12:30 in Tokyo (day): no night share at all.
  assert.equal(s.stats.night, 0);
  const lagosNight = u.summarize([{ ...rows[0], t: Date.parse('2026-12-14T02:00:00Z') }], { from: t - 86_400_000, to: t + 1000, now: t + 1000, zoneOf: (p) => zones[p] });
  assert.equal(lagosNight.stats.night, 1, '03:00 in Lagos');
});

test('actually paid: calls paid per use at their list price; Claude accounts and local models cost nothing', async () => {
  const { setPriceList, parseOpenRouter } = await import('./prices.ts');
  setPriceList(parseOpenRouter({ data: [{ id: 'deepseek/deepseek-v4-pro', pricing: { prompt: '0.000001', completion: '0.000002' } }] }, 5));
  try {
    const t = Date.parse('2026-12-01T10:00:00Z');
    const rows: import('./usagelog.ts').UsageRow[] = [
      { t, p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'claude-opus-5-5', i: 0, o: 1e6, cr: 0, cw: 0 },
      { t, p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'deepseek/deepseek-v4-pro', i: 1e6, o: 1e6, cr: 0, cw: 0 },
      { t, p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'deepseek/deepseek-v4-pro', v: 'ollama', i: 1e6, o: 0, cr: 0, cw: 0 },
      { t, p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'claude-opus-5-5', v: 'anthropic', i: 1e6, o: 0, cr: 0, cw: 0 },
    ];
    assert.equal(u.paidPerUse(rows[0]), false);
    assert.equal(u.paidPerUse(rows[1]), true, 'an OpenRouter id from before the provider was recorded');
    assert.equal(u.paidPerUse(rows[2]), false, 'a local model');
    assert.equal(u.paidPerUse(rows[3]), true, 'an Anthropic API key');
    const s = u.summarize(rows, { from: t - 86_400_000, to: t + 1000, now: t + 1000 });
    assert.equal(s.total.cost, 20 + 3 + 1 + 4);
    assert.equal(s.total.paid, 3 + 4);
    assert.deepEqual(s.paid.map((p) => [p.id, p.cost]), [['claude-opus-5-5', 4], ['deepseek/deepseek-v4-pro', 3]]);
    assert.equal(s.daily[0].paid, 7);
    assert.equal(s.prices.fetched, 5);
  } finally {
    setPriceList(null);
  }
});

test('what you pay, split: per provider; the work per day, person and task (plans at API prices, pay per use as paid)', async () => {
  const { setPriceList, parseOpenRouter } = await import('./prices.ts');
  setPriceList(parseOpenRouter({ data: [{ id: 'deepseek/deepseek-v4-pro', pricing: { prompt: '0.000001', completion: '0.000002' } }] }, 5));
  try {
    const t = Date.parse('2026-12-01T10:00:00Z');
    const rows: import('./usagelog.ts').UsageRow[] = [
      { t, p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'claude-opus-5-5', i: 0, o: 1e6, cr: 0, cw: 0 }, // $20 list, on the plan
      { t, p: 'alice', task: 'bbbbbbbb', k: 'task', m: 'claude-opus-5-5', i: 0, o: 3e6, cr: 0, cw: 0 }, // $60 list, on the plan
      { t, p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'deepseek/deepseek-v4-pro', v: 'openrouter', i: 1e6, o: 1e6, cr: 0, cw: 0 }, // $3 paid
      { t, p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'deepseek/deepseek-v4-pro', v: 'ollama', i: 1e6, o: 0, cr: 0, cw: 0 }, // local: free
    ];
    const fees = [{ vendor: 'claude', inPeriod: 40 }, { vendor: 'google', inPeriod: 10 }];
    const antigravity = [{ t, p: 'alice', antigravityTokens: 100 }, { t, p: 'bob', antigravityTokens: 300 }];
    const s = u.costSplit(rows, fees, { from: t - 86_400_000, to: t + 1000, antigravity, label: (k) => k.toUpperCase(), title: (id) => ({ aaaaaaaa: 'Build it' })[id] });
    assert.deepEqual(s.providers.map((p) => [p.kind, p.label, p.paidAs, p.cost]), [['claude', 'CLAUDE', 'subscription', 40], ['antigravity', 'ANTIGRAVITY', 'subscription', 10], ['openrouter', 'OPENROUTER', 'perUse', 3], ['ollama', 'OLLAMA', 'local', 0]]);
    assert.ok(Math.abs(s.providers.reduce((a, p) => a + p.share, 0) - 1) < 1e-9);
    assert.equal(s.providers[0].value, 80, 'the list price of the calls the plan covered');
    // Two days in the period: the work lands on the day it was done (plan calls at API prices, pay per use as paid,
    // local nothing); a day without work is empty, not a slice of the plan.
    assert.deepEqual(s.perDay.map((d) => d.day), ['2026-11-30', '2026-12-01']);
    assert.deepEqual(s.perDay[0].byProvider, {});
    assert.deepEqual(s.perDay[1].byProvider, { claude: 80, openrouter: 3 });
    assert.equal(s.work, 83);
    // Per task and per person in the same measure: the parts add up to the days.
    assert.deepEqual(s.perTask.map((x) => [x.id, x.label, x.cost]), [['bbbbbbbb', 'bbbbbbbb', 60], ['aaaaaaaa', 'Build it', 23]]);
    assert.deepEqual(s.perPerson.map((x) => [x.id, x.cost]), [['alice', 60], ['bob', 23]]);
    assert.equal(s.perPerson.reduce((a, x) => a + x.cost, 0), s.perDay.reduce((a, d) => a + d.cost, 0));
    // Who worked on which day: the same work per person, and every token (local models and Antigravity too).
    assert.deepEqual(s.perDay[1].byPerson, { alice: 60, bob: 23 });
    assert.deepEqual(s.perDay[0].byPerson, {});
    assert.deepEqual(s.perDay[1].tokensByPerson, { alice: 3e6 + 100, bob: 1e6 + 2e6 + 1e6 + 300 });
    assert.deepEqual(s.perPerson.map((x) => [x.id, x.tokens]), [['alice', 3e6 + 100], ['bob', 4e6 + 300]]);
    // What was paid splits per person and day the same way, and its tokens are the same.
    for (const d of s.actual.perDay) assert.ok(Math.abs(Object.values(d.byPerson).reduce((x, y) => x + y, 0) - d.cost) < 1e-9);
    assert.deepEqual(s.actual.perDay[1].tokensByPerson, s.perDay[1].tokensByPerson);
    assert.ok(Math.abs(s.perTask.reduce((a, x) => a + x.share, 0) - 1) < 1e-9);
    // A plan of a provider without a recorded call still counts, at nothing per call.
    const unused = u.costSplit([], [{ vendor: 'openai', inPeriod: 0 }], { from: t - 3 * 86_400_000, to: t });
    assert.deepEqual(unused.providers.map((p) => [p.kind, p.paidAs, p.cost]), [['codex', 'subscription', 0]]);
    assert.equal(unused.perDay.length, 4);
    // Codex with an API key Dreamshift supplied and a plan: both.
    const mixed = u.costSplit([{ t, k: 'task', m: 'gpt-x', v: 'codex', metered: true, i: 0, o: 0, cr: 0, cw: 0 }], [{ vendor: 'openai', inPeriod: 5 }], { from: t - 1000, to: t });
    assert.equal(mixed.providers[0].paidAs, 'mixed');
    assert.equal(u.providerOfRow({ m: 'claude-opus-5-5' }), 'claude');
    assert.equal(u.providerOfRow({ m: 'z-ai/glm-5.4' }), 'openrouter', 'an OpenRouter id from before the provider was recorded');
  } finally {
    setPriceList(null);
  }
});

test('the classifier answer: only known ids and categories count', () => {
  const got = u.parseCategories('Sure: {"aaaaaaaa": "coding", "bbbbbbbb": "Watch", "cccccccc": "dancing", "zzz": "ops"}', ['aaaaaaaa', 'bbbbbbbb', 'cccccccc']);
  assert.deepEqual(got, { aaaaaaaa: 'coding', bbbbbbbb: 'watch' });
  assert.deepEqual(u.parseCategories('no json', ['a']), {});
});

test('classifier: answered tasks are saved; a task the model leaves out stays unsorted until its third miss', async () => {
  const store = await import('./store.ts');
  const t = store.createTask({ prompt: 'Fix the login button', cwd: dir, model: 'opus', title: 'Fix login' });
  const t2 = store.createTask({ prompt: 'Watch my inbox', cwd: dir, model: 'opus', title: 'Inbox watch' });
  let calls = 0;
  const fake = (async () => {
    calls++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ [t.id]: 'coding' }) } }] }));
  }) as typeof fetch;
  await u.classifyMissing([t.id, t2.id], 'key', fake);
  assert.equal(u.categoryOf(t.id), 'coding');
  assert.equal(u.categoryOf(t2.id), undefined);
  assert.equal(calls, 2);
  await u.classifyMissing([t2.id], 'key', fake);
  await u.classifyMissing([t2.id], 'key', fake);
  assert.equal(u.categoryOf(t2.id), 'other');
  // A seed written by another process (the import script) is read again.
  fs.writeFileSync(path.join(u.usageDir(), 'categories.json'), JSON.stringify({ ...u.categories(), 'x1': { c: 'ops', at: 1 } }));
  fs.utimesSync(path.join(u.usageDir(), 'categories.json'), new Date(), new Date(Date.now() + 5000));
  assert.equal(u.categoryOf('x1'), 'ops');
});

test('classifier: the folder sent to the model hides the home user name on a Mac too', async () => {
  const store = await import('./store.ts');
  let sent = '';
  const fake = (async (_url: string, init: { body: string }) => {
    sent = init.body;
    return new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }));
  }) as typeof fetch;
  const t = store.createTask({ prompt: 'Fix things', cwd: '/Users/alice/projects/app', model: 'opus', title: 'Fix things' });
  await u.classifyMissing([t.id], 'key', fake);
  assert.ok(!sent.includes('alice'));
});

test('summary category: a deleted task counts as "other", an existing task without a category stays "unsorted"', async () => {
  const store = await import('./store.ts');
  const t = store.createTask({ prompt: 'Ping', cwd: dir, model: 'opus', title: 'Ping' });
  const now = Date.now();
  const row = (task: string): import('./usagelog.ts').UsageRow => ({ t: now, p: 'tim', task, k: 'task', m: 'claude-opus-5-5', i: 0, o: 1000, cr: 500_000, cw: 0 });
  const s = u.summarize([row(t.id), row('gone1234')], { from: now - 1000, to: now + 1000, now: now + 1000, category: u.categoryFor });
  assert.equal(s.categories.find((c) => c.id === 'other')?.calls, 1, 'the deleted task counts as other');
  assert.equal(s.categories.find((c) => c.id === 'unsorted')?.calls, 1, 'the existing, not-yet-classified task stays unsorted');
  assert.equal(s.top.find((x) => x.id === t.id)?.category, 'unsorted');
  assert.equal(u.categoryFor(t.id), undefined);
  assert.equal(u.categoryFor('gone1234'), 'other');
  assert.equal(u.categoryFor('k:orchestrator'), 'other');
});

test('actual cost allocates recorded subscription fees by account or owner and keeps unused fees visible', () => {
  const t = Date.parse('2026-12-01T10:00:00Z');
  const base = { t, k: 'task' as const, m: 'claude-opus-5-5', i: 0, o: 1e6, cr: 0, cw: 0 };
  const costs = u.costSplit([
    { ...base, task: 'build', p: 'alice', a: 'shared' },
    { ...base, task: 'review', p: 'bob', a: 'shared', o: 3e6 },
    { ...base, task: 'api', p: 'bob', v: 'anthropic' },
    { ...base, task: 'local', p: 'bob', v: 'ollama' },
  ], [
    { id: 'shared', owner: 'company', vendor: 'claude', inPeriod: 40 },
    { owner: 'alice', vendor: 'google', inPeriod: 12 },
    { owner: 'bob', vendor: 'openai', inPeriod: 8 },
  ], {
    from: t - 86_400_000, to: t,
    antigravity: [{ t, p: 'alice', task: 'mobile', antigravityTokens: 25 }, { t, p: 'alice', task: 'research', antigravityTokens: 75 }],
  });
  assert.equal(costs.work, 100);
  assert.equal(costs.actual.work, 80);
  assert.deepEqual(costs.actual.perTask.map(({ id, cost }) => [id, cost]), [
    ['review', 30], ['api', 20], ['build', 10], ['research', 9], ['mobile', 3], ['k:unassigned-plan', 8],
  ]);
  assert.deepEqual(costs.actual.perPerson.map(({ id, cost }) => [id, cost]), [['bob', 58], ['alice', 22]]);
  assert.deepEqual(costs.actual.perDay.map(({ byProvider }) => byProvider), [
    { codex: 4 }, { anthropic: 20, claude: 40, antigravity: 12, codex: 4 },
  ]);
  const total = (rows: { cost: number }[]) => rows.reduce((sum, { cost }) => sum + cost, 0);
  assert.equal(total(costs.providers), total(costs.actual.perDay));
  assert.equal(total(costs.actual.perPerson), total(costs.actual.perTask));
});

test('Antigravity list prices include historical turns and leave actual fees token-weighted', async () => {
  const { setPriceList, parseOpenRouter } = await import('./prices.ts');
  setPriceList(parseOpenRouter({ data: [
    { id: 'google/gemini-4-neon', pricing: { prompt: '0.000003', completion: '0.000015', input_cache_read: '0.00000015' } },
    { id: 'google/gemini-4-carbon', pricing: { prompt: '0.000004', completion: '0.000020', input_cache_read: '0.0000002' } },
  ] }, 5));
  try {
    assert.equal(u.agyListModel('gemini-4-neon-high'), 'gemini-4-neon');
    assert.equal(u.agyListModel('gemini-pro-orchestrator'), 'gemini-4-carbon');
    assert.equal(u.agyListModel('gemini-pro-orchestrator-argon'), 'gemini-4-argon');
    const t = Date.parse('2026-12-01T10:00:00Z');
    const antigravity = [
      { t, p: 'alice', task: 'x', antigravityTokens: 1e6 },
      { t, p: 'alice', task: 'y', antigravityTokens: 1e6, am: 'gemini-4-carbon-low' },
    ];
    const s = u.costSplit([], [{ vendor: 'google', owner: 'alice', inPeriod: 10 }], { from: t - 1000, to: t + 1000, antigravity });
    const expected = 0.2835 + 0.378;
    for (const value of [s.work, s.providers[0].value, s.perDay.at(-1)!.byProvider.antigravity, s.perPerson[0].cost]) {
      assert.ok(Math.abs(value - expected) < 1e-9, String(value));
    }
    assert.equal(s.providers[0].perUse, 0);
    assert.equal(s.actual.work, 10);
    assert.deepEqual(s.actual.perTask.map((x) => x.cost), [5, 5]);
  } finally {
    setPriceList(null);
  }
});

test('list price uses each call’s context tier across midnight and reloads changed rates', async () => {
  const { setPriceList, parseOpenRouter } = await import('./prices.ts');
  const from = Date.parse('2026-12-01T23:59:59Z');
  const to = from + 1000;
  const row = { t: from, k: 'task' as const, m: 'vendor/model', i: 500_000, o: 0, cr: 0, cw: 0 };
  const split = () => u.costSplit([row, { ...row, t: to, i: 1e6 }], [], { from, to });
  try {
    setPriceList(parseOpenRouter({ data: [{ id: row.m, pricing: { prompt: '0.000002', overrides: [{ min_prompt_tokens: 1e6, prompt: '0.000004' }] } }] }));
    assert.deepEqual(split().perDay.map((d) => d.cost), [1, 4]);
    setPriceList(parseOpenRouter({ data: [{ id: row.m, pricing: { prompt: '0.000006' } }] }));
    assert.deepEqual(split().actual.perDay.map((d) => d.cost), [3, 6]);
  } finally {
    setPriceList(null);
  }
});

test('cold Bots usage yields between days and picks up changes during the read', async () => {
  const day = Date.parse('2025-03-01T00:00:00Z');
  const next = day + 86_400_000;
  const file = (t: number) => path.join(u.usageDir(), new Date(t).toISOString().slice(0, 10) + '.jsonl');
  const row = (t: number) => JSON.stringify({ t, task: 'cold', k: 'task', m: 'test', i: 1, o: 1, cr: 0, cw: 0 }) + '\n';
  fs.mkdirSync(u.usageDir(), { recursive: true });
  for (const t of [day, next]) fs.writeFileSync(file(t), row(t));
  let finished = false;
  const warming = u.warmLedger(day, next).then(() => { finished = true; });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(finished, false);
  fs.appendFileSync(file(day), row(day + 1));
  await warming;
  assert.deepEqual(u.loadLedgerRows(day, next).map((r) => r.t), [day, day + 1, next]);
});

test('the classifier answer: a brace in prose around the JSON still reads it', () => {
  assert.deepEqual(u.parseCategories('Grouped by {kind}:\n{"aaaaaaaa": "coding"}', ['aaaaaaaa']), { aaaaaaaa: 'coding' });
});

// Settings › AI cost reads the calls in groups per day (loadCalls) instead of every row: the same split to 1e-9.
const close = (a: unknown, b: unknown, at = ''): void => {
  if (typeof a === 'number' && typeof b === 'number') {
    assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)), `${at}: ${a} vs ${b}`);
  } else if (a && b && typeof a === 'object' && typeof b === 'object') {
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), at);
    for (const k of Object.keys(a)) close((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`);
  } else assert.equal(a, b, at);
};

test('the calls in groups split exactly like every row on its own (generated ledger, whole and partial days)', async () => {
  const { setPriceList, parseOpenRouter } = await import('./prices.ts');
  setPriceList(parseOpenRouter({ data: [
    { id: 'vendor/model', pricing: { prompt: '0.000002', completion: '0.000008', input_cache_read: '0.0000002', input_cache_write: '0.0000025', overrides: [{ min_prompt_tokens: 200_000, prompt: '0.000004', completion: '0.000016' }] } },
    { id: 'openai/gpt-x', pricing: { prompt: '0.0000015', completion: '0.000006' } },
  ] }));
  try {
    const first = Date.parse('2025-05-01T00:00:00Z');
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) % n);
    const people = ['alice', 'bob', undefined];
    const kinds = [
      { m: 'claude-opus-5-5', a: 'acct-1' }, { m: 'claude-opus-5-5', a: 'acct-2' }, { m: 'claude-sonnet-5' },
      { m: 'vendor/model', v: 'openrouter' }, { m: 'gpt-x', v: 'codex' }, { m: 'gpt-x', v: 'codex', metered: true as const },
      { m: 'llama-4', v: 'ollama' }, { m: 'vendor/model', v: 'anthropic' }, { m: 'mystery-model', v: 'custom' },
    ];
    const lines = new Map<string, string[]>();
    for (let n = 0; n < 3000; n++) {
      const t = first + rnd(4 * 86_400_000);
      const big = rnd(5) === 0;
      const cw = rnd(50_000);
      const row = rnd(25) === 0
        ? { t, p: people[rnd(3)], task: `t${rnd(6)}`, antigravityTokens: 1 + rnd(9000) }
        : { t, p: people[rnd(3)], ...(rnd(4) ? { task: `t${rnd(6)}` } : rnd(2) ? { s: `sess${rnd(3)}` } : {}), k: (['task', 'workflow', 'taskdesk'] as const)[rnd(3)], ...kinds[rnd(kinds.length)], i: rnd(big ? 300_000 : 20_000), o: rnd(8000), cr: rnd(big ? 150_000 : 60_000), cw, ...(rnd(3) ? {} : { c1: rnd(cw + 5000) }) };
      const day = new Date(t).toISOString().slice(0, 10);
      lines.set(day, [...(lines.get(day) ?? []), JSON.stringify(row)]);
    }
    fs.mkdirSync(u.usageDir(), { recursive: true });
    for (const [day, l] of lines) fs.writeFileSync(path.join(u.usageDir(), `${day}.jsonl`), l.join('\n') + '\n');
    const fees = [
      { id: 'acct-1', vendor: 'claude', owner: 'alice', inPeriod: 50 },
      { vendor: 'claude', owner: 'bob', inPeriod: 30 },
      { vendor: 'openai', owner: 'alice', inPeriod: 12 },
      { vendor: 'google', owner: 'bob', inPeriod: 9 },
      { vendor: 'openai', owner: 'nobody', inPeriod: 4 },
    ];
    for (const [from, to] of [[first, first + 4 * 86_400_000 - 1], [first + 30_000_000, first + 3 * 86_400_000 + 5_000_000]]) {
      for (const pass of ['cold', 'warm', 'saved']) {
        if (pass !== 'warm') u.forgetLedger();
        const ledger = u.loadLedgerRows(from, to);
        const rows = ledger.filter((r): r is import('./usagelog.ts').UsageRow => 'm' in r);
        const antigravity = ledger.filter((r): r is import('./usagelog.ts').AntigravityTurn => 'antigravityTokens' in r);
        u.forgetLedger();
        if (pass === 'warm') await u.loadCalls(from, to);
        const calls = await u.loadCalls(from, to);
        assert.ok(calls.groups.length < rows.length / 2, 'calls of the same chat, model and day share a group');
        assert.equal(calls.groups.reduce((n, g) => n + g.n, 0), rows.length);
        const o = { from, to, label: (k: string) => k.toUpperCase(), title: (id: string) => (id === 't1' ? 'One' : undefined) };
        close(u.costSplitOf(calls.groups, fees, { ...o, antigravity: calls.antigravity }), u.costSplit(rows, fees, { ...o, antigravity }), `${pass} ${from}`);
      }
    }
    // A finished day keeps its groups on disk; they count only while the day file is the same.
    assert.ok(fs.existsSync(path.join(u.usageDir(), 'groups', '2025-05-01.json')));
  } finally {
    setPriceList(null);
  }
});

test('a day file read again: only appended bytes, a truncated or rewritten file from the start, saved groups checked', async () => {
  const day = Date.parse('2025-06-01T00:00:00Z');
  const file = path.join(u.usageDir(), '2025-06-01.jsonl');
  const row = (t: number, o = 1) => JSON.stringify({ t, task: 'tail', k: 'task', m: 'test', i: 1, o, cr: 0, cw: 0 }) + '\n';
  const outputs = () => u.loadRows(day, day + 86_400_000 - 1).map((r) => r.o);
  const calls = async () => (await u.loadCalls(day, day + 86_400_000 - 1)).groups.reduce((n, g) => n + g.n, 0);
  fs.mkdirSync(u.usageDir(), { recursive: true });
  fs.writeFileSync(file, row(day) + row(day + 1));
  u.forgetLedger();
  assert.deepEqual(outputs(), [1, 1]);
  assert.equal(await calls(), 2);
  // Appended, with a torn last line: the full lines count, the torn one once it is whole.
  fs.appendFileSync(file, row(day + 2, 2) + row(day + 3, 3).slice(0, 10));
  assert.deepEqual(outputs(), [1, 1, 2]);
  assert.equal(await calls(), 3);
  fs.appendFileSync(file, row(day + 3, 3).slice(10));
  assert.deepEqual(outputs(), [1, 1, 2, 3]);
  assert.equal(await calls(), 4);
  // Rewritten and longer (an import): read again from the start.
  fs.writeFileSync(file, row(day, 9) + row(day + 1, 8) + row(day + 2, 7) + row(day + 3, 6) + row(day + 4, 5));
  assert.deepEqual(outputs(), [9, 8, 7, 6, 5]);
  assert.equal(await calls(), 5);
  // Truncated.
  fs.writeFileSync(file, row(day, 4));
  assert.deepEqual(outputs(), [4]);
  assert.equal(await calls(), 1);
  // After a restart the saved groups stand in for the file while it is the same...
  const saved = path.join(u.usageDir(), 'groups', '2025-06-01.json');
  assert.ok(fs.existsSync(saved));
  const edit = (change: (s: { v: number; groups: { n: number }[] }) => void) => {
    const s = JSON.parse(fs.readFileSync(saved, 'utf8'));
    change(s);
    fs.writeFileSync(saved, JSON.stringify(s));
    u.forgetLedger();
  };
  edit((s) => { s.groups[0].n = 7; });
  assert.equal(await calls(), 7, 'read from the saved groups, not the rows');
  // ...a changed file, or groups of another version, are read from the rows again.
  fs.appendFileSync(file, row(day + 5));
  u.forgetLedger();
  assert.equal(await calls(), 2);
  edit((s) => { s.v = -1; s.groups[0].n = 7; });
  assert.equal(await calls(), 2);
});
