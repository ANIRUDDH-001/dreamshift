#!/usr/bin/env node
// Prints the ranking kit/featured.json is made from (docs/connectors-catalog.md "Featured"): the entries with real MCP
// usage (lib/popularity.mjs `featuredEligible`: at least 100 stars or 10,000 downloads a month of their own repository
// or package, or a remote vendor server without either that GitHub's MCP Registry lists), ranked by the service's
// reach (its domain's rank in the Majestic Million, one reach per domain), ties by usage. Over GitHub's MCP Registry
// and our setups; a server a setup replaces is that setup, one Dreamshift cannot run is left out. Write its top 15 into
// kit/featured.json in this order: the service shows the first 10 that can run for the person. Needs the network.
// Registry names here are GitHub's; check that each item is the official name (the catalog matches by repository too).
//   node kit/scripts/featured-suggest.mjs [--top 40] [--no-pypi]
import { builtinManifests, sameServer } from '../lib/manifest.mjs'
import { byReach, featuredEligible, oneReachPerDomain, packageKey, popularityOf, rankOf, repoKey, trustedDomain } from '../lib/popularity.mjs'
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
  const own = !!(g.manifest.repository || g.manifest.server?.package)
  rows.push({ item: g.name, title: g.displayName ?? g.name, prefer: 1, github: true, remote: !!g.manifest.server?.url, own, parts: popularityOf({ stars: g.stars, downloads: d, domain: r?.domain, rank: r?.rank }) })
}
for (const m of setups) {
  const repo = repoKey(m.repository)
  const stars = replacedBy.get(m.id)?.stars ?? (repo ? (byRepo.get(repo)?.stars ?? (await repoStars(repo))) : null)
  const k = packageKey(m.server.package)
  const r = rankOf(trustedDomain(m), x => ranks.get(x))
  rows.push({ item: m.id, title: `${m.title} (setup)`, prefer: 2, github: false, remote: !!m.server?.url, own: !!(repo || k), parts: popularityOf({ stars, downloads: k ? dl.get(k) : null, domain: r?.domain, rank: r?.rank }) })
}
oneReachPerDomain(rows).forEach((parts, i) => Object.assign(rows[i], { parts }, parts))
console.error(`GitHub's list: ${list.length} servers, ${(list.bytes / 1e6).toFixed(1)} MB; ${ranks.size} domain ranks`)
const featured = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'featured.json'), 'utf8')).featured
const ranked = rows.filter(r => r.reach > 0 && featuredEligible(r)).sort((a, b) => byReach(a, b) || a.item.localeCompare(b.item))
console.log(`${'#'.padStart(3)}  ${'item'.padEnd(46)} pop    usage  reach  stars   downloads/mo  domain#rank`)
ranked.slice(0, top).forEach((r, i) =>
  console.log(`${String(i + 1).padStart(3)}${featured.includes(r.item) ? '*' : ' '} ${r.item.padEnd(46)} ${r.popularity.toFixed(3)}  ${r.usage.toFixed(3)}  ${r.reach.toFixed(3)}  ${String(r.stars ?? '-').padStart(6)}  ${String(r.downloads ?? '-').padStart(12)}  ${r.domain ? `${r.domain}#${r.rank}` : ''}`),
)
console.log('\n* already in kit/featured.json')
console.log(JSON.stringify(ranked.slice(0, 15).map(r => r.item)))
