// The preview's <webview> next to the chat (main.cjs `will-attach-webview` and the preview session's permissions).
// Pure, tested in webview.test.cjs.
//
// Two kinds of pages load there, both only in the preview's own session (ARTIFACT_PARTITION: its own cookies, apart
// from Taskdesk's), always without Node, without a preload and sandboxed:
//  - the trusted pages (WEBVIEW_OK in main.cjs, PREVIEW_OK in web/links.ts): claude.ai, this computer, the tailnet,
//    share links. Pages that open in the preview by themselves (an agent's open_artifact, a card link) are only these.
//  - any web page the person opened there themselves ("Open links in › In the app"): `appSiteOk`. The web side passes
//    such a preview with `anySite` (web/links.ts `previewAllowed`), so nothing else widens.
// These other sites get no permissions (camera, microphone, location, notifications, …): `permissionAllowed`.

/**
 * Which pages the person may open in the preview themselves. Today: any http(s) page without a user name or password
 * in the address. This is the one place to narrow it (e.g. to an allowlist of hosts); web/links.ts `appSiteOk` is
 * the same rule (web/netlinks.test.ts checks both).
 */
function appSiteOk(url) {
  if (typeof url !== 'string') return false;
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && !!u.hostname;
}

/** May a <webview> attach? Only in the preview's session, with a trusted page or a page the person may open there. */
function attachAllowed({ partition, src }, { artifactPartition, trusted }) {
  if (partition !== artifactPartition || typeof src !== 'string') return false;
  return trusted.test(src) || appSiteOk(src);
}

// What a site that is not trusted may still do: copy to the clipboard (a "Copy" button) and go full screen (a video).
const OTHER_SITES = new Set(['clipboard-sanitized-write', 'fullscreen']);

/** A permission a page in the preview's session asks for: the trusted pages keep what they had (Electron's default),
 *  every other site only `OTHER_SITES`. */
function permissionAllowed(permission, url, trusted) {
  if (typeof url === 'string' && trusted.test(url)) return true;
  return OTHER_SITES.has(permission);
}

/** Where the preview's page itself may go: web pages only, never file:, javascript:, a custom app scheme, … */
function navigationAllowed(url) {
  if (typeof url !== 'string') return false;
  try {
    const p = new URL(url).protocol;
    return p === 'https:' || p === 'http:' || p === 'about:';
  } catch {
    return false;
  }
}

module.exports = { appSiteOk, attachAllowed, permissionAllowed, navigationAllowed };
