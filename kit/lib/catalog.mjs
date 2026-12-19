// Where connectors come from (docs/connectors-catalog.md), in this order:
//  1. Manifests (lib/manifest.mjs): the built-in ones in kit/connectors/, tested by us, then the team's (connectors.d,
//     a profile's connectors/). They take precedence.
//  2. The official MCP Registry (registry.modelcontextprotocol.io), searched live and converted to manifests
//     (fromRegistry). Anyone can publish there, but a name like com.notion/… needs control of notion.com. Only entries
//     the service itself publishes ("vendor") are offered unless you ask for all; registry proxies are marked as such.
// Anthropic's connector directory was a third source until it answered an empty list (2026-12-19): dropped.
import { allManifests, builtinManifests, fromRegistry, currentEntry, registryId, savedServer, trustOf } from './manifest.mjs'
import { slug } from './util.mjs'

export { registryId, trustOf }
const REGISTRY_URL = 'https://registry.modelcontextprotocol.io/v0.1/servers'

/**
 * The manifests by id as recipes (built-in and team): { id: { title, summary, server: what connectors.json keeps
 * (type, url, headers or command, args, env, launchArgs), …manifest } }. For code that looks a connector's recipe up.
 */
export function recipes() {
  return Object.fromEntries(allManifests().map(m => [m.id, { ...m, summary: m.about ?? '', server: savedServer(m.server) }]))
}

/**
 * Registry entries for a service. A plain name search matches anywhere in the name ("github" hits
 * every io.github.* entry), so vendors are looked up by namespace: ".notion/" finds com.notion/…,
 * ".slack." finds com.slack.mcp/…. `all` adds the plain search.
 */
async function registryFor(q, all) {
  const word = slug(q)
  const queries = [`.${word}/`, `.${word}.`, ...(all ? [q] : [])]
  const seen = new Map()
  for (const r of await Promise.all(queries.map(x => registry(x).catch(() => [])))) for (const e of r) seen.set(e.registryName, e)
  return [...seen.values()]
}

/** True when a vendor entry belongs to the service the query names (com.notion for "notion"). */
const isVendorFor = (e, q) => e.trust === 'vendor' && !!e.vendor && (slug(q) === e.vendor || slug(q).split('-').includes(e.vendor))

/** Official MCP Registry entries whose name contains the words (live, latest active versions only), as manifests. */
export async function registry(query) {
  const out = []
  let cursor
  for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ search: query, version: 'latest', limit: '100' })
    if (cursor) q.set('cursor', cursor)
    const res = await fetch(`${REGISTRY_URL}?${q}`, { signal: AbortSignal.timeout(15000) })
    if (!res.ok) throw new Error(`registry: HTTP ${res.status}`)
    const data = await res.json()
    for (const item of data.servers ?? []) {
      if (!currentEntry(item)) continue
      try {
        out.push(fromRegistry(item))
      } catch {}
    }
    cursor = data.metadata?.nextCursor
    if (!cursor) break
  }
  return out
}

const score = (q, e) => {
  const t = `${e.id} ${e.title} ${e.registryName ?? ''}`.toLowerCase()
  if (e.id === q) return 100
  if (e.title.toLowerCase() === q) return 90
  if (e.id.startsWith(q)) return 70
  if (t.includes(q)) return 50
  if ((e.about ?? '').toLowerCase().includes(q)) return 10
  return 0
}

const RANK = { recipe: 3, vendor: 1, community: 0, proxy: 0 }
const bare = u => (u ?? '').replace(/\/+$/, '')

/**
 * Manifests and registry entries matching the query, best first: { id, title, kind (recipe | registry), trust
 * (tested | team | vendor | community | proxy), description, score, …manifest }. `all` adds community entries.
 */
export async function search(query, { all = false } = {}) {
  const q = query.toLowerCase().trim()
  const manifests = allManifests()
  const own = manifests
    .filter(m => m.id.includes(q) || m.title.toLowerCase().includes(q))
    .map(m => ({ ...m, kind: 'recipe', trust: m.source === 'team' ? 'team' : 'tested', description: m.about ?? '', score: 200 + RANK.recipe }))
  // A manifest replaces its registry entry (registryName) and any registry entry on its server's address.
  const known = new Set([...manifests.map(m => m.registryName).filter(Boolean), ...manifests.map(m => bare(m.server.url)).filter(Boolean)])
  let reg = []
  try {
    reg = (await registryFor(q, all))
      .filter(e => !known.has(e.registryName) && !(e.server.url && known.has(bare(e.server.url))))
      .filter(e => all || isVendorFor(e, q))
      .map(e => ({ ...e, id: e.registryName, kind: 'registry', description: e.about ?? '', score: score(q, e) + RANK[e.trust] }))
      .filter(e => e.score > RANK[e.trust])
  } catch {}
  return [...own, ...reg].sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
}

/**
 * Exactly one connector for a name, as a manifest: a manifest's id or registryName, an MCP Registry name, the one
 * vendor entry for a plain name; else null.
 */
export async function resolve(name) {
  const q = name.toLowerCase().trim()
  const manifests = allManifests()
  const own = manifests.find(m => m.id === q) ?? manifests.find(m => m.registryName?.toLowerCase() === q)
  if (own) return own
  // Registry: an exact registry name is taken whoever published it (you typed it); a plain name only
  // when exactly one vendor entry matches.
  let reg = []
  try {
    reg = q.includes('/') ? await registry(q) : await registryFor(q, false)
  } catch {}
  const byName = reg.filter(e => e.registryName.toLowerCase() === q)
  if (byName.length === 1) return byName[0]
  const vendors = reg.filter(e => isVendorFor(e, q))
  if (vendors.length === 1) return vendors[0]
  return null
}

export { builtinManifests }
