// Unified password matching & ranking engine (shared/passwords/pwmatch.cases.json).
// Mirrors ios/Dreamshift/PwMatch.swift and android/.../vault/Passwords.kt (PwMatch).
// Uses the full Public Suffix List (ICANN + private suffixes, shared/passwords/psl.txt) and
// curated related-domain groups (shared/passwords/related-domains.json).
import fs from 'node:fs';
import path from 'node:path';

export type AutofillBehavior = 'anywhere' | 'exact' | 'never';

export interface MatchOptions {
  behavior?: AutofillBehavior;
  /** False on the server (agent login_fill never fills localhost or IPs); true on phones (person's own device). */
  allowLocal?: boolean;
}

export interface RankableItem {
  id: string;
  title: string;
  username?: string;
  urls: string[];
  hosts?: string[];
  urlRules?: Record<string, AutofillBehavior>;
  favorite?: boolean;
  lastUsedAt?: number;
  lastUsedForSite?: number;
  archived?: boolean;
}

const SHARED_DIR = path.resolve(import.meta.dirname, '../shared/passwords');

interface PslData {
  exact: Set<string>;
  wildcards: Set<string>;
  exceptions: Set<string>;
}

let pslCache: PslData | null = null;
let relatedCache: Map<string, Set<string>> | null = null;

function loadPsl(): PslData {
  if (pslCache) return pslCache;
  const exact = new Set<string>();
  const wildcards = new Set<string>();
  const exceptions = new Set<string>();
  const raw = fs.readFileSync(path.join(SHARED_DIR, 'psl.txt'), 'utf8');
  for (const line of raw.split('\n')) {
    const s = line.trim().toLowerCase();
    if (!s || s.startsWith('//')) continue;
    if (s.startsWith('!')) exceptions.add(s.slice(1));
    else if (s.startsWith('*.')) wildcards.add(s.slice(2));
    else exact.add(s);
  }
  pslCache = { exact, wildcards, exceptions };
  return pslCache;
}

function loadRelated(): Map<string, Set<string>> {
  if (relatedCache) return relatedCache;
  const map = new Map<string, Set<string>>();
  const raw = JSON.parse(fs.readFileSync(path.join(SHARED_DIR, 'related-domains.json'), 'utf8')) as { groups: string[][] };
  for (const group of raw.groups) {
    const norm = group.map((d) => d.trim().toLowerCase()).filter(Boolean);
    const set = new Set(norm);
    for (const d of norm) {
      const existing = map.get(d);
      if (existing) {
        for (const x of set) existing.add(x);
      } else {
        map.set(d, new Set(set));
      }
    }
  }
  relatedCache = map;
  return map;
}

export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  return h === 'localhost' || h.endsWith('.localhost') || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':');
}

export interface ParsedEndpoint {
  host: string;
  /** Empty string for default ports (80 on http, 443 on https) or no port specified. */
  port: string;
  scheme: string;
}

/** Parses a URL or bare host[:port] into normalized lowercase host + non-default port. */
export function parseEndpoint(input: string): ParsedEndpoint | null {
  const s = input.trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower.startsWith('androidapp://') || lower.startsWith('android://')) return null;
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s);
    const u = new URL(hasScheme ? s : `https://${s}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    if (!host) return null;
    let port = u.port;
    if ((u.protocol === 'https:' && port === '443') || (u.protocol === 'http:' && port === '80')) port = '';
    return { host, port, scheme: u.protocol };
  } catch {
    return null;
  }
}

/** Extracts `package` from `androidapp://<package>` (lowercased), else null. */
export function appPackageOf(url: string): string | null {
  const t = url.trim();
  if (!t.toLowerCase().startsWith('androidapp://')) return null;
  const pkg = t.slice(13).split('/')[0]?.trim().toLowerCase() ?? '';
  return pkg || null;
}

/**
 * Returns the registrable domain (eTLD+1) using the full Public Suffix List (ICANN + private suffixes).
 * Returns null for bare public suffixes (co.uk, github.io, com), localhost, IP addresses, or single-label hosts.
 */
export function registrableDomain(hostOrUrl: string): string | null {
  const raw = hostOrUrl.trim().toLowerCase().replace(/\.$/, '');
  if (!raw) return null;
  let host = raw;
  if (raw.includes('://') || raw.includes('/')) {
    const ep = parseEndpoint(raw);
    if (!ep) return null;
    host = ep.host;
  }
  if (!host || isLocalHost(host) || !host.includes('.')) return null;

  const labels = host.split('.');
  if (labels.some((l) => !l)) return null;

  const psl = loadPsl();

  // 1. Check exception rules (longest match first): !city.kawasaki.jp means suffix is kawasaki.jp, registrable is city.kawasaki.jp.
  for (let i = 0; i < labels.length; i++) {
    const sub = labels.slice(i).join('.');
    if (psl.exceptions.has(sub)) {
      return sub;
    }
  }

  // 2. Find longest matching public suffix (exact multi-label or wildcard; default fallback is 1-label TLD).
  let suffixLabels = 1;
  for (let i = 0; i < labels.length; i++) {
    const sub = labels.slice(i).join('.');
    const count = labels.length - i;
    if (count >= 2 && psl.exact.has(sub)) {
      suffixLabels = Math.max(suffixLabels, count);
      break;
    }
    if (i + 1 < labels.length) {
      const parent = labels.slice(i + 1).join('.');
      if (psl.wildcards.has(parent)) {
        suffixLabels = Math.max(suffixLabels, count);
        break;
      }
    }
  }

  // Bare public suffix itself (no registrable label before it).
  if (labels.length <= suffixLabels) return null;
  return labels.slice(labels.length - suffixLabels - 1).join('.');
}

export function areRelatedDomains(domA: string, domB: string): boolean {
  if (!domA || !domB) return false;
  if (domA === domB) return true;
  const set = loadRelated().get(domA);
  return set ? set.has(domB) : false;
}

const stripWww = (h: string) => (h.startsWith('www.') ? h.slice(4) : h);

/**
 * Scores how well a single saved item URL/host fits a page URL/host:
 * - 3: exact host (+ port), or www. equivalent in 'anywhere' mode
 * - 2: page is a subdomain of item host (not for www. item)
 * - 1: same registrable domain (PSL + private suffixes) or curated related-domain group
 * - 0: no match
 */
export function urlMatch(itemUrl: string, pageUrl: string, opts: MatchOptions = {}): number {
  const behavior: AutofillBehavior = opts.behavior ?? 'anywhere';
  if (behavior === 'never') return 0;

  const item = parseEndpoint(itemUrl);
  const page = parseEndpoint(pageUrl);
  if (!item || !page) return 0;

  const itemLocal = isLocalHost(item.host);
  const pageLocal = isLocalHost(page.host);
  if (itemLocal || pageLocal) {
    if (!opts.allowLocal) return 0;
    return item.host === page.host && item.port === page.port ? 3 : 0;
  }

  // Non-standard port on either side requires exact host + port match (1Password 8.12.48).
  if (item.port || page.port) {
    if (item.port !== page.port) return 0;
    return item.host === page.host ? 3 : 0;
  }

  if (behavior === 'exact') {
    return item.host === page.host ? 3 : 0;
  }

  // An item saved for a bare public suffix (github.io, vercel.app, co.uk) matches nothing.
  const itemReg = registrableDomain(item.host);
  if (!itemReg) return 0;
  const pageReg = registrableDomain(page.host);
  if (!pageReg) return 0;

  if (item.host === page.host || stripWww(item.host) === stripWww(page.host)) return 3;
  if (!item.host.startsWith('www.') && page.host.endsWith(`.${item.host}`) && itemReg === pageReg) return 2;
  if (itemReg === pageReg) return 1;
  if (areRelatedDomains(itemReg, pageReg)) return 1;
  return 0;
}

/**
 * Scores an item against a web page URL and/or an Android app package.
 * Respects per-URL autofill behaviors (`urlRules`).
 */
export function itemMatchScore(
  item: Pick<RankableItem, 'urls' | 'hosts' | 'urlRules' | 'archived'>,
  pageUrl: string,
  appPkg?: string | null,
  allowLocal = false,
): number {
  if (item.archived) return 0;
  let best = 0;

  if (pageUrl) {
    const candidates = item.urls.length > 0 ? item.urls : (item.hosts ?? []);
    for (const u of candidates) {
      const behavior = item.urlRules?.[u] ?? 'anywhere';
      const s = urlMatch(u, pageUrl, { behavior, allowLocal });
      if (s > best) best = s;
    }
  }

  if (appPkg) {
    const want = appPkg.trim().toLowerCase();
    if (want) {
      for (const u of item.urls) {
        if (item.urlRules?.[u] === 'never') continue;
        if (appPackageOf(u) === want) {
          best = Math.max(best, 3);
        }
      }
    }
  }

  return best;
}

/**
 * Ranks matching items in 1Password order:
 * 1. Match score descending (exact host > subdomain > same registrable/related)
 * 2. Favorite first
 * 3. Last used on this site/app descending
 * 4. Last used anywhere descending
 * 5. Title A→Z (case-insensitive)
 * 6. Username A→Z (case-insensitive)
 */
export function rankMatches<T extends RankableItem>(
  items: T[],
  pageUrl: string,
  opts: { appPkg?: string | null; allowLocal?: boolean; limit?: number } = {},
): Array<{ item: T; score: number }> {
  const scored: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    const score = itemMatchScore(item, pageUrl, opts.appPkg, opts.allowLocal ?? false);
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const favA = a.item.favorite ? 1 : 0;
    const favB = b.item.favorite ? 1 : 0;
    if (favB !== favA) return favB - favA;
    const siteA = a.item.lastUsedForSite ?? 0;
    const siteB = b.item.lastUsedForSite ?? 0;
    if (siteB !== siteA) return siteB - siteA;
    const usedA = a.item.lastUsedAt ?? 0;
    const usedB = b.item.lastUsedAt ?? 0;
    if (usedB !== usedA) return usedB - usedA;
    const tCmp = a.item.title.toLowerCase().localeCompare(b.item.title.toLowerCase());
    if (tCmp !== 0) return tCmp;
    return (a.item.username ?? '').toLowerCase().localeCompare((b.item.username ?? '').toLowerCase());
  });
  return opts.limit && opts.limit > 0 ? scored.slice(0, opts.limit) : scored;
}


/** The site an item is for, as shown on line 3 of a picker row: registrable domain of the first web URL, else its host. */
export function siteLabel(urls: string[]): string {
  for (const u of urls) {
    const ep = parseEndpoint(u);
    if (ep) return registrableDomain(ep.host) ?? ep.host;
  }
  return '';
}

/**
 * The title a picker row shows. A title that is only the item's own address ("accounts.google.com", imported from
 * Chrome) becomes the site's name ("Google"), so rows read like 1Password's. Any other title stays as typed.
 */
export function displayTitle(title: string, urls: string[]): string {
  const t = title.trim();
  const hosts = urls.map((u) => parseEndpoint(u)?.host).filter((h): h is string => !!h);
  if (t) {
    let norm = t.toLowerCase();
    if (norm.includes('://')) norm = parseEndpoint(norm)?.host ?? norm;
    norm = stripWww(norm.replace(/[/.]+$/, ''));
    const hostLike = hosts.some((h) => stripWww(h) === norm || registrableDomain(h) === norm);
    if (!hostLike) return t;
  }
  const host = hosts[0];
  if (!host) return t;
  const reg = registrableDomain(host);
  if (!reg) return host;
  const label = reg.split('.')[0] ?? '';
  return label ? label[0].toUpperCase() + label.slice(1) : host;
}
