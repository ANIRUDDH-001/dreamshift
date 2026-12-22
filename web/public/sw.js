// Dreamshift's service worker. Two jobs:
// 1. Web Push (server/webpush.ts): shows notifications while no Dreamshift tab is open, and opens the task on a click.
// 2. The app's own files for a start without a connection (web/offlinecache.ts keeps the chats): the page (`/`) comes
//    from the network first and from the kept copy only when the network fails (or a gateway such as the Dreamshift
//    network's proxy says the server does not answer, 502 or 504; a 503 is the service's own page while it rebuilds); the built files (/assets/<name>-<hash>) are kept per
//    build and served from the copy first, since a hashed file never changes. Nothing else is touched: /api/,
//    /preview/, /mcp/, the live connection, sign-in pages and every other address go to the network as if there were
//    no worker (`routeOf`).
// A new build replaces the copy: each load of the page from the network reads its build (its main script), keeps its
// files, then the page, and drops the files of older builds. Online the page always comes from the network.
const SHELL = 'ds-shell-v1';
const ASSETS = 'ds-assets-';
// Files next to the page that are not hashed: from the network first, the copy when it fails.
const STATIC = ['/icon-512.png', '/manifest.webmanifest', '/brand/', '/channels/', '/connectors/'];

/** What the worker does with a request: 'shell' (the page), 'asset' (a hashed file), 'static', or null (the network,
 *  untouched). Pure; tested in web/sw.test.ts. */
function routeOf(method, url, mode, origin) {
  if (method !== 'GET') return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.origin !== origin) return null;
  if (mode === 'navigate') return u.pathname === '/' || u.pathname === '/index.html' ? 'shell' : null;
  if (u.search) return null;
  if (u.pathname.startsWith('/assets/')) return 'asset';
  if (STATIC.some((p) => (p.endsWith('/') ? u.pathname.startsWith(p) : u.pathname === p))) return 'static';
  return null;
}

/** Whether an answer of the network to the page means "show the kept copy": a gateway (the Dreamshift network's proxy)
 *  saying the server does not answer. A device removed from the network never gets it (the app says why instead). */
function useCopyFor(status, netError) {
  return (status === 502 || status === 504) && netError !== 'removed';
}

/** The build of a page: a short hash of the hashed files it names (any of them changes with a new build), or null
 *  when it names none (not the app's page). */
function buildOf(html) {
  const files = assetsOf(html);
  if (!files.some((f) => f.endsWith('.js'))) return null;
  let h = 5381;
  for (const c of files.join('|')) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return h.toString(36);
}

/** The hashed files a page names (its scripts, styles and preloads). */
function assetsOf(html) {
  const out = new Set();
  for (const m of html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)) out.add(m[1]);
  return [...out];
}

const cacheName = (build) => ASSETS + build;

/** Keep a page that came from the network, with its files; older builds' files go. */
async function keepPage(res) {
  const html = await res.clone().text();
  const build = buildOf(html);
  if (!build) return; // not the app's page (a proxy's sign-in page): never kept
  const cache = await caches.open(cacheName(build));
  // The page is kept only once its files are: a kept page whose files are missing would draw nothing.
  for (const a of assetsOf(html)) {
    if (await cache.match(a)) continue;
    const r = await fetch(a, { credentials: 'same-origin' });
    if (!r.ok || r.type !== 'basic') return;
    await cache.put(a, r);
  }
  await (await caches.open(SHELL)).put('/', res);
  for (const k of await caches.keys()) if (k.startsWith(ASSETS) && k !== cacheName(build)) await caches.delete(k);
}

/** The cache of the kept page's build (where the files it loads later go). */
async function currentAssets() {
  const page = await caches.match('/', { cacheName: SHELL });
  const build = page ? buildOf(await page.text()) : null;
  return build ? caches.open(cacheName(build)) : null;
}

/** The kept page as it is served without a connection: marked with its build (the same hash as the server's
 *  /api/build: the first 16 hex digits of SHA-256 of index.html), so the app, once live again, loads the server's
 *  build if it is a newer one (web/offlinecache.ts staleCopyBuild). Pure. */
function markCopy(html, build) {
  const meta = `<meta name="dreamshift-copy-build" content="${String(build).replace(/[^0-9a-f]/g, '')}">`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + meta) : meta + html;
}

async function servedCopy() {
  const kept = await caches.match('/', { cacheName: SHELL });
  if (!kept) return null;
  const bytes = await kept.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  const html = markCopy(new TextDecoder().decode(bytes), hash);
  return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

async function shell(e) {
  const kept = servedCopy;
  let res;
  try {
    res = await fetch(e.request);
  } catch (err) {
    const copy = await kept();
    if (copy) return copy;
    throw err;
  }
  if (res.ok && res.type === 'basic' && !res.redirected) {
    e.waitUntil(keepPage(res.clone()).catch(() => {}));
    return res;
  }
  if (useCopyFor(res.status, res.headers.get('x-taskdesk-net-error'))) return (await kept()) || res;
  return res;
}

async function asset(req) {
  const kept = await caches.match(req.url, { ignoreVary: true });
  if (kept) return kept;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') {
    const cache = await currentAssets().catch(() => null);
    if (cache) await cache.put(req.url, res.clone()).catch(() => {});
  }
  return res;
}

async function staticFile(req) {
  try {
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      await caches.open(SHELL).then((c) => c.put(req.url, copy)).catch(() => {});
    }
    return res;
  } catch (err) {
    const kept = await caches.match(req.url, { cacheName: SHELL });
    if (kept) return kept;
    throw err;
  }
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      // Caches of an older layout of this worker go.
      for (const k of await caches.keys()) if (k.startsWith('ds-') && k !== SHELL && !k.startsWith(ASSETS)) await caches.delete(k);
      await self.clients.claim();
    })(),
  ),
);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const route = routeOf(req.method, req.url, req.mode, self.location.origin);
  if (route === 'shell') e.respondWith(shell(e));
  else if (route === 'asset') e.respondWith(asset(req));
  else if (route === 'static') e.respondWith(staticFile(req));
});

// The page names the files it loaded (also those before this worker ran, on the first start): kept for the next start.
self.addEventListener('message', (e) => {
  const d = e.data;
  if (!d || d.type !== 'ds-keep-assets' || !Array.isArray(d.urls) || e.origin !== self.location.origin) return;
  e.waitUntil(
    (async () => {
      // The first start: the page itself came before this worker ran, so it is not kept yet.
      if (!(await currentAssets())) {
        const r = await fetch('/', { credentials: 'same-origin' }).catch(() => null);
        if (r && r.ok && r.type === 'basic' && !r.redirected) await keepPage(r).catch(() => {});
      }
      const cache = await currentAssets();
      if (!cache) return;
      for (const u of d.urls.slice(0, 400)) {
        if (routeOf('GET', u, 'no-cors', self.location.origin) !== 'asset') continue;
        const path = new URL(u).pathname;
        if (await cache.match(path)) continue;
        const r = await fetch(path, { credentials: 'same-origin' }).catch(() => null);
        if (r && r.ok && r.type === 'basic') await cache.put(path, r).catch(() => {});
      }
    })(),
  );
});

self.addEventListener('push', (e) => {
  let n = {};
  try {
    n = e.data ? e.data.json() : {};
  } catch {
    n = { title: 'Dreamshift', body: e.data ? e.data.text() : '' };
  }
  const tag = n.taskId ? `taskdesk-${n.taskId}` : n.tag ? `taskdesk-${n.tag}` : undefined;
  e.waitUntil(
    self.registration.showNotification(n.title || 'Dreamshift', {
      body: n.body || '',
      // The same tag as the open tab's own notification (web/notify.ts): one notification per task, the newest.
      tag,
      renotify: !!tag,
      icon: '/icon-512.png',
      requireInteraction: !!n.urgent,
      actions: n.actions?.slice(0, self.Notification?.maxActions ?? 3),
      data: { taskId: n.taskId || null, url: n.url || (n.taskId ? `/?task=${encodeURIComponent(n.taskId)}` : '/'),
        taskVersion: n.taskVersion, answer: n.answer, askId: n.askId },
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { taskId, url, taskVersion, answer, askId } = e.notification.data || {};
  e.waitUntil(
    (async () => {
      const action = e.action;
      const body = action === 'answer' && answer && askId ? { text: answer, askId, mode: 'continue' }
        : action === 'remind' ? { until: Date.now() + 3600000, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }
        : action === 'archive' ? {} : null;
      if (body && taskVersion && taskId && /^[a-zA-Z0-9_-]+$/.test(taskId)) {
        const method = action === 'answer' ? 'reply' : action;
        try {
          const result = await fetch('/api/tasks/' + taskId + '/' + method, {
            method: 'POST', mode: 'same-origin', redirect: 'error',
            headers: { 'x-taskdesk': '1', 'content-type': 'application/json' },
            body: JSON.stringify({ ...body, taskVersion }),
          });
          if (result.ok && (await result.json()).ok) return;
        } catch { /* Offline, signed out or stale: show the chat. Never retry a write blindly. */ }
      }
      const reply = action === 'reply';
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const tab = tabs.find((c) => new URL(c.url).origin === self.location.origin);
      if (tab) {
        await tab.focus();
        tab.postMessage({ type: 'taskdesk-open', taskId, url, reply });
        return;
      }
      await self.clients.openWindow(reply && taskId ? '/?task=' + encodeURIComponent(taskId) + '&reply=1' : url || '/');
    })(),
  );
});
