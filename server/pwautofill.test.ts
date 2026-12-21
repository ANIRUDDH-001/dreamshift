// AutoFill in the person's Chrome, the server's part (pwautofill.ts, docs/passwords.md "AutoFill in Chrome"): the rows
// of a page, ranked like the phones, with only the asking computer's own `keep` box; the switches; the extension's proof.
// Fake keys only.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createECDH } from 'node:crypto';

process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pwautofill-'));
process.env.TASKDESK_SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pwautofill-secrets-'));
process.env.TASKDESK_LOGINS_KEY_FILE = path.join(process.env.TASKDESK_DATA, 'logins-key.json');
fs.writeFileSync(
  path.join(process.env.TASKDESK_DATA, 'people.json'),
  JSON.stringify({ people: [{ id: 'erin', name: 'Erin', logins: ['erin@example.com'], linuxUser: 'td-erin', admin: true, git: { name: 'Erin', email: 'erin@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' }] }),
);
(await import('./people.ts')).reloadPeople();
const sl = await import('./sitelogins.ts');
const sealed = await import('./sealed.ts');
const pw = await import('./pwstore.ts');
const af = await import('./pwautofill.ts');
const settings = await import('./settings.ts');

const keepAlive = setInterval(() => {}, 1000);
after(() => clearInterval(keepAlive));

const key = () => {
  const e = createECDH('prime256v1');
  e.generateKeys();
  return { pub: e.getPublicKey().toString('base64'), priv: e.getPrivateKey() };
};
const PASSWORD = ['fake', 'autofill', 'pass', '9'].join('-');

test('the page\'s logins: ranked, this computer\'s own box only, no secret in the clear, the switches applied', () => {
  const P = 'erin';
  const mine = key();
  const other = key();
  sl.registerComputerKey(P, { publicKey: mine.pub, host: 'erins-laptop', node: 'node-laptop' });
  sl.registerComputerKey(P, { publicKey: other.pub, host: 'erins-desktop', node: 'node-desktop' });
  const free = pw.createVault(P, { name: 'Everyday', level: 'free' });
  const bank = pw.createVault(P, { name: 'Bank', level: 'approval' });
  const g = pw.putItem(P, free.slug, { kind: 'login', title: 'Google', urls: ['https://accounts.google.com/'], username: 'erin@example.com', password: PASSWORD, otp: 'JBSWY3DPEHPK3PXP' });
  const mail = pw.putItem(P, free.slug, { kind: 'login', title: 'Mail', urls: ['https://mail.google.com/'], username: 'erin2@example.com', password: PASSWORD });
  const b = pw.putItem(P, bank.slug, { kind: 'login', title: 'My bank', urls: ['https://bank.example/'], username: 'erin-bank', password: PASSWORD });
  pw.putItem(P, free.slug, { kind: 'note', title: 'A note about google.com', notes: 'x' });

  const kid = sealed.keyCode(mine.pub);
  const r = af.autofillRows(P, 'https://accounts.google.com/v3/signin/identifier?x=1', { kid });
  assert.equal(r.site, 'google.com');
  assert.equal(r.autoSignIn, true);
  assert.deepEqual(r.rows.map((x) => x.id), [g.id, mail.id], 'the exact host first, then the same site');
  const row = r.rows[0];
  assert.equal(row.suggested, true);
  assert.equal(row.user, 'erin@example.com', 'a free vault\'s username is named');
  assert.equal(row.otp, true);
  assert.equal(row.keep?.kid, kid, 'only this computer\'s box');
  assert.equal(sealed.open(mine.priv, mine.pub, row.keep!, sealed.aadFor('keep', P, free.slug)).startsWith('tdv_'), true);
  assert.ok(!JSON.stringify(r).includes(PASSWORD), 'no password in the clear');
  assert.ok(!JSON.stringify(r).includes('JBSWY3DPEHPK3PXP'), 'no code secret in the clear');

  const none = af.autofillRows(P, 'https://accounts.google.com/', { kid: null });
  assert.equal(none.rows[0].keep, null, 'no box without the asking computer\'s key');
  assert.equal(af.autofillRows(P, 'https://accounts.google.com/', { kid: 'nope' }).rows[0].keep, null);

  const bankRows = af.autofillRows(P, 'https://bank.example/login', { kid });
  assert.equal(bankRows.rows[0].id, b.id);
  assert.equal(bankRows.rows[0].user, null, 'a vault that asks keeps its username sealed');
  assert.ok(bankRows.rows[0].fields.username, 'sealed, for this computer to open');

  assert.equal(af.autofillRows(P, 'https://evil.example/', { kid }).rows.length, 0, 'nothing for another site');
  const found = af.autofillRows(P, 'https://evil.example/', { kid, q: 'bank' });
  assert.deepEqual(found.rows.map((x) => [x.id, x.suggested]), [[b.id, false]], 'search: found, never suggested');
  const picked = af.autofillRows(P, 'https://evil.example/', { kid, item: { vault: free.slug, id: g.id } });
  assert.deepEqual(picked.rows.map((x) => [x.id, x.suggested]), [[g.id, false]]);

  settings.saveSettings({ autoSignIn: false, noAutoSignIn: [g.id] }, P);
  const off = af.autofillRows(P, 'https://accounts.google.com/', { kid });
  assert.equal(off.autoSignIn, false);
  assert.equal(off.rows.find((x) => x.id === g.id)?.noAuto, true);
  assert.equal(off.rows.find((x) => x.id === mail.id)?.noAuto, false);
  settings.saveSettings({ autoSignIn: true, noAutoSignIn: [] }, P);

  assert.throws(() => af.autofillRows(P, 'not a url'), /No page address/);
});

test('the extension\'s proof: the bridge token over the nonce and the relay\'s port, nothing else', () => {
  const token = 'tdb_' + 'x'.repeat(40);
  const nonce = 'n'.repeat(32);
  const proof = af.autofillProof(token, nonce, '127.0.0.1:40123');
  assert.equal(af.checkAutofillProof(token, nonce, proof, 40123), true);
  assert.equal(af.checkAutofillProof(token, nonce, proof, 40124), false, 'another port');
  assert.equal(af.checkAutofillProof('other', nonce, proof, 40123), false, 'another token');
  assert.equal(af.checkAutofillProof(null, nonce, proof, 40123), false, 'no Chrome connected');
  assert.equal(af.checkAutofillProof(token, 'short', proof, 40123), false);
  assert.equal(af.checkAutofillProof(token, nonce, 'zz', 40123), false);
  assert.equal(af.checkAutofillProof(token, nonce, proof, 80), false, 'a port below 1024');
  // The bridge's own challenge has another label: a bridge proof never opens an AutoFill session.
  assert.notEqual(proof, af.autofillProof(token, nonce, '127.0.0.1:40124'));
});

test('settings: the per-login list keeps only ids, at most once each', () => {
  const ids = ['a'.repeat(26), 'b'.repeat(26)];
  assert.deepEqual(settings.noAutoSignInOf([...ids, ids[0], 'bad', 7, 'C'.repeat(26)]), ids);
  assert.deepEqual(settings.noAutoSignInOf('x'), []);
});
