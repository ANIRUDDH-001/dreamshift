#!/usr/bin/env node
// Suggests kit/featured.json (docs/connectors-catalog.md "Featured"): the most used MCP servers worldwide, strictly by
// the catalog's own rule (lib/popularity.mjs: GitHub stars and package downloads, or the service's reach in the
// Majestic Million, one reach per domain), over GitHub's MCP Registry and our setups. The featured list is its top 10
// as it is, developer tools included, never a pick because we use it; left out only what Dreamshift cannot add
// (unsupported) and a server a setup replaces (the setup stands for it). Needs the network; not a test.
//   node kit/scripts/featured-suggest.mjs [--top 40] [--no-pypi]
import { builtinManifests, sameServer } from '../lib/manifest.mjs'
import { oneReachPerDomain, packageKey, popularityOf, rankOf, repoKey, trustedDomain } from '../lib/popularity.mjs'
import { domainRanks, downloads, githubList, repoStars } from './registries.mjs'
import fs from 'node:fs'
import path from 'node:path'

const arg = (n, d) => {
  const i = process.argv.indexOf(n)
  return i > 0 ? process.argv[i + 1] : d
}
const top = Number(arg('--top', 40))
const [list, ranks] = await Promise.all([githubList(), domainRanks()])
const setups = builtinManifests().filter(m => !m.unsupported)
// A server a setup replaces is that setup (it takes the server's stars); one Dreamshift cannot run is left out.
const replacedBy = new Map()
for (const g of list) {
  const m = setups.find(s => sameServer(s, g.manifest))
  if (m && !replacedBy.has(m.id)) replacedBy.set(m.id, g)
}
const replaced = new Set(replacedBy.values())
const gh = list.filter(g => !g.manifest.unsupported && !replaced.has(g))
const keys = [...gh.flatMap(g => g.packages), ...setups.map(m => packageKey(m.server.package)).filter(Boolean)].filter(k => !process.argv.includes('--no-pypi') || k.startsWith('npm:'))
const dl = await downloads(keys)
const byRepo = new Map(list.filter(g => g.repo).map(g => [g.repo, g]))
const rows = []
for (const g of gh) {
  const d = Math.max(0, ...g.packages.map(k => dl.get(k) ?? 0)) || null
  const r = rankOf(trustedDomain({ source: 'github', registryName: g.name }), x => ranks.get(x))
  rows.push({ item: g.name, title: g.displayName ?? g.name, prefer: 1, parts: popularityOf({ stars: g.stars, downloads: d, domain: r?.domain, rank: r?.rank }) })
}
for (const m of setups) {
  const repo = repoKey(m.repository)
  const stars = replacedBy.get(m.id)?.stars ?? (repo ? (byRepo.get(repo)?.stars ?? (await repoStars(repo))) : null)
  const k = packageKey(m.server.package)
  const r = rankOf(trustedDomain(m), x => ranks.get(x))
  rows.push({ item: m.id, title: `${m.title} (setup)`, prefer: 2, parts: popularityOf({ stars, downloads: k ? dl.get(k) : null, domain: r?.domain, rank: r?.rank }) })
}
oneReachPerDomain(rows).forEach((parts, i) => Object.assign(rows[i], parts))
console.error(`GitHub's list: ${list.length} servers, ${(list.bytes / 1e6).toFixed(1)} MB; ${ranks.size} domain ranks`)
const featured = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'featured.json'), 'utf8')).featured
rows.sort((a, b) => b.popularity - a.popularity || b.usage - a.usage || a.item.localeCompare(b.item))
console.log(`${'#'.padStart(3)}  ${'item'.padEnd(46)} pop    usage  reach  stars   downloads/mo  domain#rank`)
rows.slice(0, top).forEach((r, i) =>
  console.log(`${String(i + 1).padStart(3)}${featured.includes(r.item) ? '*' : ' '} ${r.item.padEnd(46)} ${r.popularity.toFixed(3)}  ${r.usage.toFixed(3)}  ${r.reach.toFixed(3)}  ${String(r.stars ?? '-').padStart(6)}  ${String(r.downloads ?? '-').padStart(12)}  ${r.domain ? `${r.domain}#${r.rank}` : ''}`),
)
console.log('\n* already in kit/featured.json')
