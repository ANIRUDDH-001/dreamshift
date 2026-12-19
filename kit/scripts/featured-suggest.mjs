#!/usr/bin/env node
// Suggests kit/featured.json (docs/connectors-catalog.md "Featured"): the most used MCP servers worldwide, scored by the
// catalog's own rule (lib/popularity.mjs: GitHub stars and package downloads, or the service's Tranco reach), over
// GitHub's MCP Registry and our setups. Needs the network; not a test. Pick by hand from the top: servers people connect
// to a service or tool they use, no developer-only toys, never a pick because we use it.
//   node kit/scripts/featured-suggest.mjs [--top 40] [--no-pypi]
import { builtinManifests } from '../lib/manifest.mjs'
import { packageKey, popularityOf, rankOf, repoKey, trustedDomain } from '../lib/popularity.mjs'
import { downloads, githubList, repoStars, trancoRanks } from './registries.mjs'
import fs from 'node:fs'
import path from 'node:path'

const arg = (n, d) => {
  const i = process.argv.indexOf(n)
  return i > 0 ? process.argv[i + 1] : d
}
const top = Number(arg('--top', 40))
const [gh, ranks] = await Promise.all([githubList(), trancoRanks()])
const setups = builtinManifests()
const keys = [...gh.flatMap(g => g.packages), ...setups.map(m => packageKey(m.server.package)).filter(Boolean)].filter(k => !process.argv.includes('--no-pypi') || k.startsWith('npm:'))
const dl = await downloads(keys)
const byRepo = new Map(gh.filter(g => g.repo).map(g => [g.repo, g]))
const rows = []
for (const g of gh) {
  const d = Math.max(0, ...g.packages.map(k => dl.get(k) ?? 0)) || null
  const r = rankOf(trustedDomain({ source: 'github', registryName: g.name }), x => ranks.get(x))
  rows.push({ item: g.name, title: g.displayName ?? g.name, ...popularityOf({ stars: g.stars, downloads: d, domain: r?.domain, rank: r?.rank }) })
}
for (const m of setups) {
  const repo = repoKey(m.repository)
  const stars = repo ? (byRepo.get(repo)?.stars ?? (await repoStars(repo))) : null
  const k = packageKey(m.server.package)
  const r = rankOf(trustedDomain(m), x => ranks.get(x))
  rows.push({ item: m.id, title: `${m.title} (setup)`, ...popularityOf({ stars, downloads: k ? dl.get(k) : null, domain: r?.domain, rank: r?.rank }) })
}
const featured = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'featured.json'), 'utf8')).featured
rows.sort((a, b) => b.popularity - a.popularity)
console.log(`${'#'.padStart(3)}  ${'item'.padEnd(46)} pop    usage  reach  stars   downloads/mo  domain#rank`)
rows.slice(0, top).forEach((r, i) =>
  console.log(`${String(i + 1).padStart(3)}${featured.includes(r.item) ? '*' : ' '} ${r.item.padEnd(46)} ${r.popularity.toFixed(3)}  ${r.usage.toFixed(3)}  ${r.reach.toFixed(3)}  ${String(r.stars ?? '-').padStart(6)}  ${String(r.downloads ?? '-').padStart(12)}  ${r.domain ? `${r.domain}#${r.rank}` : ''}`),
)
console.log('\n* already in kit/featured.json')
