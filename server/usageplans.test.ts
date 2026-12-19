import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plansLoading } from './routes/usage.ts';

type V = 'claude' | 'google';

test('a vendor without a lookup is never listed as loading', () => {
  assert.deepEqual(plansLoading({ busy: new Set(['google', 'claude']), ready: new Set() }), ['claude', 'google']);
});

test('each vendor finishes separately on its first lookup', () => {
  const snapshot = { busy: new Set<V>(['claude', 'google']), ready: new Set<V>() };
  snapshot.busy.delete('claude');
  snapshot.ready.add('claude');
  assert.deepEqual(plansLoading(snapshot), ['google']);
  snapshot.busy.delete('google');
  snapshot.ready.add('google');
  assert.deepEqual(plansLoading(snapshot), []);
});

test('a refresh of plans already known is not loading: the last plans stand (no follow-up read)', () => {
  const snapshot = { busy: new Set<V>(['claude', 'google']), ready: new Set<V>(['claude']) };
  assert.deepEqual(plansLoading(snapshot), ['google']);
});
