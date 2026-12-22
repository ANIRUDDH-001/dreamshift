import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failedPart, onceUntilFail } from './lazyload.ts';

test('a lazy part that failed to load (no connection) loads again on the next try; one that loaded is kept', async () => {
  let calls = 0;
  let online = false;
  const load = onceUntilFail(async () => {
    calls++;
    if (!online) throw new Error('Failed to fetch dynamically imported module');
    return 'page';
  });
  await assert.rejects(load());
  online = true;
  assert.equal(await load(), 'page');
  assert.equal(await load(), 'page');
  assert.equal(calls, 2);
});

test('while the saved copy shows, a part that cannot load says so instead of the error screen', () => {
  assert.equal(failedPart(true), 'offline-note');
  assert.equal(failedPart(false), 'error-screen');
});
