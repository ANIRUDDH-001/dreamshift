import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BACK_MS, RECONNECTING_AFTER_MS, connStatus, retryDelay, type ConnInput, type ConnStatus } from './connstatus.ts';

type File = {
  reconnectingAfterMs: number;
  backMs: number;
  cases: { name: string; in: ConnInput; want: ConnStatus }[];
  retryDelay: { failures: number; ms: number }[];
};
const file = JSON.parse(fs.readFileSync(new URL('./connstatus.cases.json', import.meta.url), 'utf8')) as File;

test('connstatus: the timings are the ones the cases name', () => {
  assert.equal(file.reconnectingAfterMs, RECONNECTING_AFTER_MS);
  assert.equal(file.backMs, BACK_MS);
});
for (const c of file.cases) test(`connstatus: ${c.name}`, () => assert.deepEqual(connStatus(c.in), c.want));
for (const c of file.retryDelay) test(`connstatus: retry after ${c.failures} failures`, () => assert.equal(retryDelay(c.failures), c.ms));
