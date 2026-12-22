import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

// The service worker as the browser runs it (web/public/sw.js), its pure parts read from the script itself.
const source = readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
const listeners = new Map<string, unknown>();
const ctx = createContext({ URL, self: { addEventListener: (type: string, fn: unknown) => listeners.set(type, fn), location: { origin: 'https://box.example.com' } } });
runInContext(source, ctx);
type Fn = (...a: unknown[]) => unknown;
const sw = ctx as unknown as { routeOf: Fn; useCopyFor: Fn; buildOf: Fn; assetsOf: Fn };
const O = 'https://box.example.com';
const route = (url: string, mode = 'cors', method = 'GET') => sw.routeOf(method, url, mode, O);

test('the worker keeps only the app page and its files; everything else goes to the network untouched', () => {
  assert.equal(route(`${O}/`, 'navigate'), 'shell');
  assert.equal(route(`${O}/?task=abc`, 'navigate'), 'shell');
  assert.equal(route(`${O}/index.html`, 'navigate'), 'shell');
  assert.equal(route(`${O}/assets/index-AbC123.js`), 'asset');
  assert.equal(route(`${O}/assets/geist-latin-400-normal-x.woff2`), 'asset');
  assert.equal(route(`${O}/connectors/github.svg`), 'static');
  assert.equal(route(`${O}/icon-512.png`), 'static');
  for (const u of [
    `${O}/api/tasks?archived=none`,
    `${O}/api/me`,
    `${O}/ws?batch=1`,
    `${O}/mcp/t1`,
    `${O}/vaultmcp/t1/google`,
    `${O}/preview/tok/index.html`,
    `${O}/oauth/google/x`,
    `${O}/sw.js`,
    `${O}/assets/index-AbC123.js?x=1`,
    'https://other.example.com/assets/index-AbC123.js',
  ])
    assert.equal(route(u), null, u);
  // Other pages of the same origin (a preview in a frame, the demo, a sign-in page) are never served from the copy.
  for (const u of [`${O}/preview/tok/`, `${O}/demo.html`, `${O}/where.html`, `${O}/oauth/cb/x`, `${O}/assets/x.js`]) assert.equal(route(u, 'navigate'), null, u);
  // Only reads.
  assert.equal(route(`${O}/`, 'navigate', 'POST'), null);
  assert.equal(route(`${O}/assets/index-AbC123.js`, 'cors', 'HEAD'), null);
});

test('the copy of the page stands in only when the network fails or a gateway says the server is away', () => {
  assert.equal(sw.useCopyFor(502, null), true);
  // 503 is the service's own "Loading the new version…" page while it rebuilds: never the old copy.
  assert.equal(sw.useCopyFor(503, null), false);
  assert.equal(sw.useCopyFor(504, null), true);
  // A device removed from the Dreamshift network: the app says why, never the copy.
  assert.equal(sw.useCopyFor(502, 'removed'), false);
  for (const s of [200, 302, 401, 403, 404, 500]) assert.equal(sw.useCopyFor(s, null), false, String(s));
});

test('a page names its files under /assets/, and its build is a hash of them', () => {
  const html = `<!doctype html><html><head>
    <link rel="manifest" href="/manifest.webmanifest" />
    <script type="module" crossorigin src="/assets/index-B9x_1.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/vendor-Q2.js">
    <link rel="stylesheet" crossorigin href="/assets/index-C3.css">
  </head><body><div id="root"></div></body></html>`;
  const build = sw.buildOf(html);
  assert.match(String(build), /^[a-z0-9]+$/);
  // Any file of the page that changes is a new build (vite may keep the first script's name across builds).
  assert.notEqual(sw.buildOf(html.replace('vendor-Q2', 'vendor-Q3')), build);
  assert.equal(sw.buildOf(html), build);
  assert.deepEqual([...(sw.assetsOf(html) as string[])], ['/assets/index-B9x_1.js', '/assets/vendor-Q2.js', '/assets/index-C3.css']);
  // A page that is not the app (a proxy's sign-in page) has no build and is never kept.
  assert.equal(sw.buildOf('<html><body>Sign in</body></html>'), null);
});

test('the worker still handles Web Push and its clicks, and answers fetches', () => {
  for (const type of ['install', 'activate', 'fetch', 'message', 'push', 'notificationclick']) assert.equal(typeof listeners.get(type), 'function', type);
});
