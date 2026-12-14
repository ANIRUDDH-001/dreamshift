const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { appSiteOk, attachAllowed, permissionAllowed, navigationAllowed } = require('./webview.cjs');

// The trusted pages as main.cjs has them (WEBVIEW_OK).
const main = fs.readFileSync(path.join(__dirname, 'main.cjs'), 'utf8');
const m = /const WEBVIEW_OK =\s*\/(.+)\/;\n/.exec(main);
assert.ok(m, 'WEBVIEW_OK in main.cjs');
const trusted = new RegExp(m[1]);
const P = 'persist:claude';
const opts = { artifactPartition: P, trusted };

test('appSiteOk: web pages only, no user name or password in the address', () => {
  for (const ok of ['https://example.com/', 'http://example.com/x?y=1#z', 'https://sub.example.org:8443/a', 'HTTPS://EXAMPLE.COM']) assert.equal(appSiteOk(ok), true, ok);
  for (const no of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi', 'about:blank', 'vscode://file/x', 'taskdesk://join?x', 'chrome://settings', 'https://user:pw@example.com/', 'https://user@example.com/', 'not a url', '', null, undefined, 42]) assert.equal(appSiteOk(no), false, String(no));
});

test('attachAllowed: only the preview session, trusted pages and web pages', () => {
  assert.equal(attachAllowed({ partition: P, src: 'https://claude.ai/public/artifacts/x' }, opts), true);
  assert.equal(attachAllowed({ partition: P, src: 'http://localhost:5173/' }, opts), true);
  assert.equal(attachAllowed({ partition: P, src: 'https://example.com/' }, opts), true);
  assert.equal(attachAllowed({ partition: P, src: 'file:///etc/passwd' }, opts), false);
  assert.equal(attachAllowed({ partition: P, src: 'javascript:alert(1)' }, opts), false);
  assert.equal(attachAllowed({ partition: P, src: '' }, opts), false);
  assert.equal(attachAllowed({ partition: P }, opts), false);
  // Another session (Taskdesk's own, or none) never gets a webview, whatever the page.
  assert.equal(attachAllowed({ partition: '', src: 'https://claude.ai/' }, opts), false);
  assert.equal(attachAllowed({ partition: 'persist:other', src: 'https://example.com/' }, opts), false);
});

test('permissionAllowed: trusted pages keep theirs, other sites only clipboard write and full screen', () => {
  assert.equal(permissionAllowed('media', 'https://claude.ai/new', trusted), true);
  assert.equal(permissionAllowed('notifications', 'http://localhost:3000/', trusted), true);
  for (const p of ['media', 'geolocation', 'notifications', 'midi', 'openExternal', 'clipboard-read', 'hid', 'serial', 'usb', 'pointerLock', 'display-capture']) {
    assert.equal(permissionAllowed(p, 'https://example.com/', trusted), false, p);
  }
  assert.equal(permissionAllowed('clipboard-sanitized-write', 'https://example.com/', trusted), true);
  assert.equal(permissionAllowed('fullscreen', 'https://example.com/', trusted), true);
  assert.equal(permissionAllowed('media', undefined, trusted), false);
  // A look-alike host is not trusted.
  assert.equal(permissionAllowed('media', 'https://claude.ai.example.com/', trusted), false);
});

test('navigationAllowed: the preview page goes to web pages only', () => {
  for (const ok of ['https://example.com/', 'http://localhost:5173/', 'about:blank']) assert.equal(navigationAllowed(ok), true, ok);
  for (const no of ['file:///etc/passwd', 'javascript:alert(1)', 'vscode://x', 'taskdesk://join?x', 'data:text/html,hi', '', null]) assert.equal(navigationAllowed(no), false, String(no));
});
