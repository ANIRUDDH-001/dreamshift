// AutoFill in the person's own Chrome, the server's part (docs/passwords.md "AutoFill in Chrome"): the logins of one
// page for the desktop app on the person's computer (electron/autofill.cjs), which opens them there. The server sends
// what it may: titles, sites, the usernames of free vaults (it opens those anyway, like `phoneVaultsOf`), and for each
// login its sealed fields with this computer's own `keep` box of the vault. Nothing here is readable without that
// computer's key and the person's yes on it; a protected vault's username stays sealed too.
//
// Ranking: shared/passwords/pwmatch.cases.json through server/pwmatch.ts (exact host, subdomain, same registrable
// domain; favorites, last use), the rows the phones show (displayTitle, siteLabel, vault).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { displayTitle, rankMatches, registrableDomain, parseEndpoint, siteLabel } from './pwmatch.ts';
import { phoneVaultsOf, storedVaults } from './pwstore.ts';
import { getSettings } from './settings.ts';
import type { Sealed } from './sealed.ts';

export const SUGGEST_MAX = 20;
export const FOUND_MAX = 50;

export type AutofillRow = {
  vault: string;
  vaultName: string;
  level: string;
  id: string;
  title: string;
  user: string | null;
  site: string;
  otp: boolean;
  passkey: boolean;
  favorite: boolean;
  noAuto: boolean;
  suggested: boolean;
  publicKey: string;
  fields: Partial<Record<'username' | 'password' | 'otp', Sealed>>;
  keep: Sealed | null;
};

/** The page's site as a person reads it ("google.com" for accounts.google.com; the host for localhost or an IP). */
export function pageSite(url: string): string {
  const ep = parseEndpoint(url);
  if (!ep) return '';
  return registrableDomain(ep.host) ?? ep.host;
}

/**
 * The rows for `url`: the logins for this site (ranked, at most 20, `suggested`), plus those whose title, site or
 * username has `q` (at most 50), plus `item` (one login the person picked from a search). `kid` names the asking
 * computer's key: its `keep` box of each vault goes along, no other device's.
 */
export function autofillRows(person: string, url: string, opts: { kid?: string | null; q?: string; item?: { vault: string; id: string } | null } = {}) {
  const ep = parseEndpoint(url);
  if (!ep) throw new Error('No page address.');
  const s = getSettings(person || null);
  const off = new Set(s.noAutoSignIn);
  const stored = new Map(storedVaults(person).map((v) => [v.slug, v]));
  type Cand = { id: string; title: string; urls: string[]; hosts: string[]; favorite: boolean; lastUsedAt: number | undefined; username?: string; urlRules?: Record<string, 'anywhere' | 'exact' | 'never'>; row: Omit<AutofillRow, 'suggested'> };
  const all: Cand[] = [];
  for (const v of phoneVaultsOf(person)) {
    const sv = stored.get(v.slug);
    const keep = (opts.kid && sv?.keepComputers?.find((b) => b.kid === opts.kid)) || null;
    for (const i of v.items as Array<(typeof v.items)[number] & { user?: string }>) {
      if (i.archived || i.kind !== 'login') continue;
      const f = i.fields as Partial<Record<string, Sealed>>;
      if (!f.password && !f.username && !f.otp) continue;
      all.push({
        id: i.id,
        title: i.title,
        urls: i.urls,
        hosts: i.hosts,
        favorite: !!i.favorite,
        lastUsedAt: i.lastUsedAt ?? undefined,
        username: i.user,
        urlRules: (i.urlRules ?? undefined) as Cand['urlRules'],
        row: {
          vault: v.slug,
          vaultName: v.name,
          level: v.level,
          id: i.id,
          title: displayTitle(i.title, i.urls),
          user: typeof i.user === 'string' && i.user ? i.user : null,
          site: siteLabel(i.urls),
          otp: !!f.otp,
          passkey: false,
          favorite: !!i.favorite,
          noAuto: off.has(i.id),
          publicKey: v.publicKey,
          fields: { ...(f.username ? { username: f.username } : {}), ...(f.password ? { password: f.password } : {}), ...(f.otp ? { otp: f.otp } : {}) },
          keep,
        },
      });
    }
  }
  // The person's own computer: localhost and private addresses count (urlMatch's allowLocal), exact host and port only.
  const ranked = rankMatches(all, url, { allowLocal: true, limit: SUGGEST_MAX });
  const rows: AutofillRow[] = ranked.map((r) => ({ ...r.item.row, suggested: true }));
  const seen = new Set(rows.map((r) => `${r.vault}/${r.id}`));
  const q = (opts.q ?? '').trim().toLowerCase();
  if (q) {
    const hits = all
      .filter((c) => !seen.has(`${c.row.vault}/${c.id}`) && [c.row.title, c.title, c.row.site, c.username ?? '', ...c.hosts].some((x) => x.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || a.row.title.localeCompare(b.row.title))
      .slice(0, FOUND_MAX);
    for (const c of hits) {
      rows.push({ ...c.row, suggested: false });
      seen.add(`${c.row.vault}/${c.id}`);
    }
  }
  if (opts.item && !seen.has(`${opts.item.vault}/${opts.item.id}`)) {
    const c = all.find((x) => x.row.vault === opts.item!.vault && x.id === opts.item!.id);
    if (c) rows.push({ ...c.row, suggested: false });
  }
  return { person, site: pageSite(url), autoSignIn: s.autoSignIn, rows };
}

/**
 * The sealed usernames of every live login of one vault (`{users: slug}`): the desktop app opens them right after the
 * person's yes opened that vault there, and keeps them in its own device-only cache (electron/autofillusers.cjs), so
 * the picker names each account of a protected vault before the next unlock. Sealed to the vault's key like every
 * field; the server reads nothing. An unknown vault: an empty list.
 */
export function autofillUsers(person: string, slug: string) {
  const v = phoneVaultsOf(person).find((x) => x.slug === slug);
  if (!v) return { vault: slug, publicKey: null, users: [] as Array<{ id: string; username: Sealed }> };
  const users: Array<{ id: string; username: Sealed }> = [];
  for (const i of v.items) {
    const f = i.fields as Partial<Record<string, Sealed>>;
    if (i.archived || i.kind !== 'login' || !f.username) continue;
    users.push({ id: i.id, username: f.username });
  }
  return { vault: v.slug, publicKey: v.publicKey, users };
}

/** The extension's answer to the desktop app's nonce: HMAC-SHA256 with the person's bridge token over the nonce and
 *  the relay's address (chrome-extension/extension/autofill/worker.js autofillProof; electron/autofill.cjs). */
export function autofillProof(token: string, nonce: string, hostPort: string): string {
  return createHmac('sha256', token).update(`taskdesk-autofill-v1|${nonce}|${hostPort}`).digest('hex');
}
export function checkAutofillProof(token: string | null, nonce: unknown, proof: unknown, port: unknown): boolean {
  if (!token || typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce) || typeof proof !== 'string' || !/^[0-9a-f]{64}$/.test(proof)) return false;
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1024 || p > 65535) return false;
  const want = Buffer.from(autofillProof(token, nonce, `127.0.0.1:${p}`));
  const got = Buffer.from(proof);
  return want.length === got.length && timingSafeEqual(want, got);
}
