// Shared by featured-suggest.mjs and setups-drift.mjs (maintainer scripts, need the network): GitHub's MCP Registry,
// the Tranco top list and monthly package downloads, read the way the service reads them
// (server/connectorgithub.ts, server/connectorpopularity.ts).
import { packageKey, repoKey } from '../lib/popularity.mjs'

const UA = { 'user-agent': 'dreamshift-connector-scripts', accept: 'application/json' }
const HINT = { npx: 'npm', node: 'npm', uvx: 'pypi', uv: 'pypi', python: 'pypi', pip: 'pypi' }

/** GitHub's list: { name, displayName, stars, org, repo, urls, packages } per server. */
export async function githubList() {
  const out = []
  let cursor = null
  for (let page = 0; page < 60; page++) {
    const u = new URL('https://api.mcp.github.com/v0/servers')
    u.searchParams.set('limit', '100')
    if (cursor) u.searchParams.set('cursor', cursor)
    const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(60000) })
    if (!r.ok) throw new Error(`api.mcp.github.com answered ${r.status}`)
    const j = await r.json()
    for (const item of j.servers ?? []) {
      const s = item.server ?? {}
      const x = item['x-github'] ?? {}
      if (!s.name) continue
      out.push({
        name: s.name,
        displayName: x.display_name,
        stars: typeof x.stargazer_count === 'number' ? x.stargazer_count : null,
        org: x.is_in_organization === true,
        repo: repoKey(s.repository?.url) ?? (x.name_with_owner ? x.name_with_owner.toLowerCase() : null),
        urls: (s.remotes ?? []).map(r => String(r.url ?? '').replace(/\/+$/, '').toLowerCase()).filter(Boolean),
        packages: (s.packages ?? []).map(p => packageKey({ type: HINT[p.runtime_hint] ?? p.registry_name, name: p.name })).filter(Boolean),
      })
    }
    cursor = j.metadata?.next_cursor ?? j.metadata?.nextCursor ?? null
    if (!cursor) break
  }
  return out
}

/** Tranco's latest top 100,000 as a Map domain → rank (TASKDESK_TRANCO_URL: a CSV of your own). */
export async function trancoRanks() {
  let url = process.env.TASKDESK_TRANCO_URL
  if (url === 'off') return new Map()
  if (!url) {
    const j = await (await fetch('https://tranco-list.eu/api/lists/date/latest', { headers: UA })).json()
    url = `https://tranco-list.eu/download/${j.list_id}/100000`
  }
  const text = await (await fetch(url, { signal: AbortSignal.timeout(120000) })).text()
  const ranks = new Map()
  for (const line of text.split('\n')) {
    const [r, d] = line.trim().split(',')
    if (d && Number(r) > 0 && !ranks.has(d)) ranks.set(d.toLowerCase(), Number(r))
  }
  return ranks
}

/** Monthly downloads of "npm:<name>" / "pypi:<name>" keys (PyPI one a second). */
export async function downloads(keys) {
  const out = new Map()
  const npm = [...new Set(keys.filter(k => k.startsWith('npm:')).map(k => k.slice(4)))]
  const plain = npm.filter(n => !n.startsWith('@'))
  for (let i = 0; i < plain.length; i += 128) {
    const batch = plain.slice(i, i + 128)
    try {
      const j = await (await fetch(`https://api.npmjs.org/downloads/point/last-month/${batch.map(encodeURIComponent).join(',')}`, { headers: UA })).json()
      for (const n of batch) out.set(`npm:${n}`, (batch.length === 1 ? j : j?.[n])?.downloads ?? null)
    } catch {}
  }
  for (const n of npm.filter(n => /^@[a-z0-9._~-]+\/[a-z0-9._~-]+$/i.test(n))) {
    try {
      out.set(`npm:${n}`, (await (await fetch(`https://api.npmjs.org/downloads/point/last-month/${n}`, { headers: UA })).json())?.downloads ?? null)
    } catch {}
  }
  for (const k of [...new Set(keys.filter(k => k.startsWith('pypi:')))]) {
    await new Promise(r => setTimeout(r, 1000))
    try {
      const r = await fetch(`https://pypistats.org/api/packages/${encodeURIComponent(k.slice(5))}/recent`, { headers: UA })
      if (r.status === 429) break
      out.set(k, (await r.json())?.data?.last_month ?? null)
    } catch {}
  }
  return out
}

/** Stars of a repository from GitHub's API (no token: 60 calls an hour). */
export async function repoStars(repo) {
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}`, { headers: UA })
    return r.ok ? ((await r.json()).stargazers_count ?? null) : null
  } catch {
    return null
  }
}
