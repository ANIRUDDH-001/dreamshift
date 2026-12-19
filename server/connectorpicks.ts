// The services Dreamshift offers first, for the places that list a few instead of the whole catalog: the phone apps'
// "Connect a service" (GET /api/logins `catalog`), the setup agent's brief (setupitems.ts "connectors") and the
// connect task's brief (GET /api/connectors/prompt, connectprompt.ts). They come from the catalog's own sources, never
// a list of their own: kit/featured.json in its order (docs/connectors-catalog.md "Featured"), each item one of our
// setups (kit/connectors) or a registry name of the service's index (connectorindex.ts); a registry entry one of our
// setups runs as well (same address or package) is that setup. An item the index does not have yet is left out.
import fs from 'node:fs';
import path from 'node:path';
import { builtinManifests, runsOn, sameServer } from '../kit/lib/manifest.mjs';
import { FEATURED_SIZE } from '../kit/lib/popularity.mjs';
import { connectorIndex, type Manifest } from './connectorindex.ts';
import { ROOT } from './routes/router.ts';

/** How Connect goes (the phone apps act on it): login and none at once, key, app and account through a task. */
export type How = 'login' | 'key' | 'app' | 'account' | 'none';
/** One service: `id` is the connector's default name, `add` what `taskdesk add` and POST /api/connectors/connect take. */
export type Pick = { id: string; title: string; about: string; how: How; add: string };

let featuredItems: string[] | null = null;
/** Tests: another featured list (null reads kit/featured.json again). */
export function setFeatured(items: string[] | null) {
  featuredItems = items;
}
/** kit/featured.json's items, read once (a broken file is no featured row, never an error). */
export function featured(): string[] {
  if (featuredItems) return featuredItems;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'kit', 'featured.json'), 'utf8')) as { featured?: unknown };
    featuredItems = Array.isArray(j.featured) ? j.featured.filter((x): x is string => typeof x === 'string') : [];
  } catch (e) {
    console.log(`[connector-picks] kit/featured.json unreadable: ${(e as Error).message}`);
    featuredItems = [];
  }
  return featuredItems;
}

export function howOf(m: Pick | Manifest): How {
  if ('how' in m) return m.how;
  switch (m.auth?.kind) {
    case 'key':
      return 'key';
    case 'oauth-app':
      return 'app';
    case 'account':
      return 'account';
    case 'oauth':
    case 'cimd':
      return 'login';
    default:
      return 'none';
  }
}

const pickOf = (m: Manifest, add: string): Pick => ({ id: m.id, title: m.title || m.id, about: m.about ?? '', how: howOf(m), add });

/** Every one of our setups, as a pick. */
export function setupPicks(): Pick[] {
  return builtinManifests().map((m) => pickOf(m, m.id));
}

/** The manifest behind a featured item, a setup's id or a registry name (a registry entry a setup runs as well is the
 *  setup), and what `add` takes for it. */
function manifestFor(item: string): { m: Manifest; add: string } | null {
  const setups = builtinManifests();
  const own = setups.find((m) => m.id === item);
  if (own) return { m: own, add: own.id };
  const entry = connectorIndex().get(item);
  if (!entry || entry.unsupported) return null;
  const same = setups.find((m) => sameServer(m, entry));
  return same ? { m: same, add: same.id } : { m: entry, add: item };
}

/** A featured item, a setup's id or a registry name as a pick. */
export function pickFor(item: string): Pick | null {
  const f = manifestFor(item);
  return f ? pickOf(f.m, f.add) : null;
}

/** kit/featured.json's items as picks, in its order, each once: the first 10 that can run where the person's
 *  connectors run (`platform`; a setup for another computer is skipped and the next one comes up). */
export function featuredPicks(platform: string = process.platform): Pick[] {
  const out: Pick[] = [];
  for (const item of featured()) {
    if (out.length >= FEATURED_SIZE) break;
    const f = manifestFor(item);
    if (!f || !runsOn(f.m, platform)) continue;
    const p = pickOf(f.m, f.add);
    if (!out.some((x) => x.add === p.add)) out.push(p);
  }
  return out;
}

/** A pick by its id (the connector's default name, what GET /api/logins listed) or by what `add` takes. */
export function findPick(id: string): Pick | null {
  return featuredPicks().find((p) => p.id === id || p.add === id) ?? setupPicks().find((p) => p.id === id) ?? pickFor(id);
}

// Connector names that do not start with the pick's id (older kits called Microsoft 365 "microsoft").
const NAME_ALIAS: Record<string, string[]> = { ms365: ['microsoft'] };

/** The connector that has a pick already: one named like it, or starting with it (google-work), or null. */
export function connectedAs(p: Pick, names: string[]): string | null {
  const heads = [p.id.toLowerCase(), ...(NAME_ALIAS[p.id] ?? [])];
  return names.find((n) => heads.some((h) => n.toLowerCase() === h || n.toLowerCase().startsWith(`${h}-`))) ?? null;
}
