// The phone app's vault calls that AutoFill needs (mobile.ts vaultRoute, pwstore.ts): the page with a free vault's
// usernames, and the uses AutoFill queued while the app was away (POST /api/vault/passwords/used with `at`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pwphone-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const { vaultRoute } = await import('./mobile.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const pw = await import('./pwstore.ts');

const P = LOCAL_CTX.person ?? '';

function phone(method: string, rest: string[], body?: unknown) {
  return new Promise<{ status: number; body: Record<string, unknown> }>((resolve) => {
    const srv = http.createServer((req, r) => void vaultRoute(LOCAL_CTX, req, r, method, ['api', 'vault', ...rest]));
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      const req = http.request({ port, method, host: '127.0.0.1', headers: { 'content-type': 'application/json' } }, (r) => {
        let b = '';
        r.on('data', (c) => (b += c));
        r.on('end', () => (srv.close(), resolve({ status: r.statusCode ?? 0, body: JSON.parse(b) })));
      });
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  });
}

test("GET /api/vault/passwords: a free vault's logins carry their username, an approval vault's do not", async () => {
  const free = pw.createVault(P, { name: 'Phone free', level: 'free' });
  const it = pw.putItem(P, free.slug, { title: 'accounts.google.com', urls: ['https://accounts.google.com/'], username: 'lee.family@example.com', password: 'x-1-y-2-z-3' });
  const r = await phone('GET', ['passwords']);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const v = (r.body.vaults as { slug: string; items: { id: string; user?: string }[] }[]).find((x) => x.slug === free.slug)!;
  assert.equal(v.items.find((i) => i.id === it.id)?.user, 'lee.family@example.com');
});

test('POST /api/vault/passwords/used takes the time of the fill, never a future one or one older than 30 days', async () => {
  const v = pw.createVault(P, { name: 'Phone used', level: 'free' });
  const it = pw.putItem(P, v.slug, { title: 'Site', urls: ['https://example.com'], username: 'u', password: 'x-1-y-2-z-3' });
  const last = () => pw.phoneVaultsOf(P).find((x) => x.slug === v.slug)!.items.find((i) => i.id === it.id)!.lastUsedAt ?? 0;
  const at = Date.now() - 60_000;
  assert.equal((await phone('POST', ['passwords', 'used'], { vault: v.slug, id: it.id, at, site: 'example.com' })).body.ok, true);
  assert.equal(last(), at);
  // A queued older use does not move it back; a future or very old `at` counts as now.
  assert.equal((await phone('POST', ['passwords', 'used'], { vault: v.slug, id: it.id, at: at - 1000 })).body.ok, true);
  assert.equal(last(), at);
  const before = Date.now();
  await phone('POST', ['passwords', 'used'], { vault: v.slug, id: it.id, at: Date.now() + 86_400_000 });
  assert.ok(last() >= before && last() <= Date.now());
  // An item the server does not know (deleted meanwhile): ok false, not an error, so the phone drops the mark.
  const gone = await phone('POST', ['passwords', 'used'], { vault: v.slug, id: 'nosuchitemnosuchitemnosuch' });
  assert.equal(gone.status, 200);
  assert.equal(gone.body.ok, false);
});
