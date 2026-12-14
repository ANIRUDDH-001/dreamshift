import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from './api.ts';
import { appPage, linksInServerBrowser, localhostIsMac, plainClick, previewable, safeHref, serverBrowserUrl } from './links.ts';

const o = 'https://myserver.tailxxxx.ts.net';
const t = (place?: string) => ({ id: 'a', place }) as Task;

test('only my server tasks in server mode send links to the server browser', () => {
  assert.equal(linksInServerBrowser(true, t(), true), true);
  assert.equal(linksInServerBrowser(true, t('gpu-box'), true), true);
  assert.equal(linksInServerBrowser(true, t('my-mac'), true), false);
  assert.equal(linksInServerBrowser(false, t(), true), false);
  assert.equal(linksInServerBrowser(true, t(), false), false);
  assert.equal(linksInServerBrowser(true, null, true), false);
});

test('web addresses go, Taskdesk pages, files and other schemes stay', () => {
  assert.equal(serverBrowserUrl('https://github.com/x/pull/1', o), 'https://github.com/x/pull/1');
  assert.equal(serverBrowserUrl('http://localhost:5173/', o), 'http://localhost:5173/');
  assert.equal(serverBrowserUrl('/api/media/x.png', o), null);
  assert.equal(serverBrowserUrl(`${o}/api/media/x.png`, o), null);
  assert.equal(serverBrowserUrl('file:///Users/x/a.mp4', o), null);
  assert.equal(serverBrowserUrl('mailto:a@b.c', o), null);
  assert.equal(serverBrowserUrl('', o), null);
});

test('a modified or middle click opens on this device', () => {
  const c = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  assert.equal(plainClick(c), true);
  assert.equal(plainClick({ ...c, metaKey: true }), false);
  assert.equal(plainClick({ ...c, ctrlKey: true }), false);
  assert.equal(plainClick({ ...c, button: 1 }), false);
});

test('previewable: tailnet and claude.ai pages, localhost only when it is the Mac', () => {
  assert.equal(previewable('https://box.tailXXXX.ts.net:5701/', false), true);
  assert.equal(previewable('https://box.tailXXXX.ts.net', false), true);
  assert.equal(previewable('https://claude.ai/public/artifacts/abc', false), true);
  assert.equal(previewable('http://localhost:5173/', true), true);
  assert.equal(previewable('http://127.0.0.1:5173/x', true), true);
  assert.equal(previewable('http://localhost:5173/', false), false);
  assert.equal(previewable('https://github.com/x/pull/1', true), false);
  assert.equal(previewable('https://example.com/', true), false);
  assert.equal(previewable('http://box.tailXXXX.ts.net/', true), false);
});

test('localhostIsMac: server mode only on the place my-mac, Mac mode on this Mac', () => {
  assert.equal(localhostIsMac(true, { place: 'my-mac' }), true);
  assert.equal(localhostIsMac(true, { place: 'mac' }), false);
  assert.equal(localhostIsMac(true, {}), false);
  assert.equal(localhostIsMac(false, {}), true);
  assert.equal(localhostIsMac(false, { place: 'mac' }), true);
  assert.equal(localhostIsMac(false, { place: 'gpu-box' }), false);
  assert.equal(localhostIsMac(false, null), false);
});

test('previewNavKey: back, forward and the start page; plain or Alt keys do nothing', async () => {
  const { previewNavKey } = await import('./links.ts');
  const k = (key: string, o: Partial<KeyboardEvent> = {}) => previewNavKey({ key, metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, ...o });
  assert.equal(k('['), null, "⌘[ is Back between tasks, not the preview's");
  assert.equal(k('ArrowLeft'), 'back');
  assert.equal(k(']'), null);
  assert.equal(k('ArrowRight'), 'forward');
  assert.equal(k('ArrowUp'), 'start');
  assert.equal(k('ArrowLeft', { metaKey: false }), null);
  assert.equal(k('ArrowLeft', { altKey: true }), null);
  assert.equal(k('ArrowUp', { shiftKey: true }), null);
});

test('a link to a Taskdesk page opens here in the app (link chips and Markdown links in cards and messages)', () => {
  assert.equal(appPage('#/settings/voice'), true);
  assert.equal(appPage('#/todos'), true);
  assert.equal(appPage('https://example.com/#/settings'), false);
  assert.equal(appPage('/preview/a.png'), false);
  assert.equal(appPage('#top'), false);
  assert.equal(appPage(null), false);
  assert.equal(appPage(undefined), false);
});

test('safeHref: allows http(s), mailto, taskdesk, app routes and previews; rejects javascript:, data:, vbscript: and control chars', () => {
  assert.equal(safeHref('https://example.com/path?q=1#h'), 'https://example.com/path?q=1#h');
  assert.equal(safeHref('http://localhost:5173/'), 'http://localhost:5173/');
  assert.equal(safeHref('mailto:user@example.com'), 'mailto:user@example.com');
  assert.equal(safeHref('taskdesk://netshare/abcdef123456'), 'taskdesk://netshare/abcdef123456');
  assert.equal(safeHref('#/settings/connectors'), '#/settings/connectors');
  assert.equal(safeHref('/preview/tok123/index.html'), '/preview/tok123/index.html');
  assert.equal(safeHref('/s/abcdef123456/'), '/s/abcdef123456/');
  assert.equal(safeHref('  https://example.com  '), 'https://example.com');
  for (const bad of [
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    '  javascript:alert(document.domain)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    '\u0000javascript:alert(1)',
    'vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
    'blob:https://example.com/123',
    'file:///etc/passwd',
    '//evil.example/x',
    'https://',
    '',
    '   ',
  ]) {
    assert.equal(safeHref(bad), null, `should reject ${JSON.stringify(bad)}`);
  }
  assert.equal(safeHref(null), null);
  assert.equal(safeHref(undefined), null);
});

test('previewAllowed: any web page only when the person opened it in the app', async () => {
  const { previewAllowed, appSiteOk } = await import('./links.ts');
  // Pages that open by themselves: only the trusted ones.
  assert.equal(previewAllowed('https://claude.ai/public/artifacts/abc'), true);
  assert.equal(previewAllowed('https://example.com/'), false);
  assert.equal(previewAllowed('https://github.com/x/pull/1', false), false);
  // Opened In the app: any http(s) page.
  assert.equal(previewAllowed('https://example.com/', true), true);
  assert.equal(previewAllowed('http://example.com/a?b#c', true), true);
  assert.equal(previewAllowed('https://claude.ai/new', true), true);
  // Never another scheme, or an address with a user name or password.
  for (const no of ['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hi', 'about:blank', 'vscode://file/x', 'taskdesk://join?x', 'https://user:pw@example.com/', 'not a url', '']) {
    assert.equal(previewAllowed(no, true), false, no);
    assert.equal(appSiteOk(no), false, no);
  }
});
