// AutoFill's device-only cache of the protected vaults' usernames (autofillusers.cjs): encrypted on disk, one scope at
// a time, a vault replaced as a whole, nothing written without safeStorage. Fake names only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createUserCache } = require('./autofillusers.cjs');

/** safeStorage as a test double: reversible, but never the plain text on disk. */
const fakeSafe = (on = true) => ({
  isEncryptionAvailable: () => on,
  encryptString: (s) => Buffer.from(`sealed:${Buffer.from(s).toString('base64')}`),
  decryptString: (b) => Buffer.from(String(b).replace(/^sealed:/, ''), 'base64').toString('utf8'),
});

test('kept encrypted, read back by a new app start, a vault replaced as a whole', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-afusers-'));
  const file = path.join(dir, 'autofill-users.bin');
  const c = createUserCache({ file, safeStorage: fakeSafe() });
  const scope = 'http://127.0.0.1:1|erin|kid1';
  assert.equal(c.name(scope, 'bank', 'a'), '');
  c.learn(scope, 'bank', { a: 'erin@example.com', b: 'erin.work@example.org' });
  c.learn(scope, 'work', { c: 'erin-work' });
  assert.ok(!fs.readFileSync(file, 'utf8').includes('erin@example.com'), 'never in the clear on disk');
  const again = createUserCache({ file, safeStorage: fakeSafe() });
  assert.equal(again.name(scope, 'bank', 'b'), 'erin.work@example.org');
  // The next unlock of the vault: b was deleted, so its name goes.
  again.learn(scope, 'bank', { a: 'erin@example.com' });
  assert.equal(again.name(scope, 'bank', 'b'), '');
  assert.equal(again.name(scope, 'work', 'c'), 'erin-work', 'another vault stays');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('another server, person or key wipes it; clear removes the file; no safeStorage: memory only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-afusers-'));
  const file = path.join(dir, 'autofill-users.bin');
  const c = createUserCache({ file, safeStorage: fakeSafe() });
  c.learn('s1|erin|k1', 'bank', { a: 'erin@example.com' });
  assert.equal(c.name('s2|erin|k1', 'bank', 'a'), '', 'another server');
  assert.equal(c.name('s1|erin|k1', 'bank', 'a'), '', 'wiped, not kept beside');
  assert.ok(!fs.existsSync(file));
  c.learn('s1|erin|k1', 'bank', { a: 'erin@example.com' });
  assert.equal(c.name('s1|erin|k2', 'bank', 'a'), '', 'a new key after an unpair');
  c.learn('s1|erin|k1', 'bank', { a: 'erin@example.com' });
  c.clear();
  assert.ok(!fs.existsSync(file));
  assert.equal(c.name('s1|erin|k1', 'bank', 'a'), '');

  const plain = createUserCache({ file, safeStorage: fakeSafe(false) });
  plain.learn('s1|erin|k1', 'bank', { a: 'erin@example.com' });
  assert.equal(plain.name('s1|erin|k1', 'bank', 'a'), 'erin@example.com');
  assert.ok(!fs.existsSync(file), 'nothing written without encryption');
  fs.rmSync(dir, { recursive: true, force: true });
});
