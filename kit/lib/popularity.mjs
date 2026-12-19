// How much a connector is used (docs/connectors-catalog.md "Popularity"): one score from 0 to 1, the larger of two parts,
// never a bonus for being ours. The one rule for the service's catalog (server/connectorpopularity.ts, which fetches the
// numbers) and kit/scripts/featured-suggest.mjs.
//   usage  the MCP server itself: its repository's GitHub stars and its package's monthly downloads (npm, PyPI), each
//          on a log scale, the larger of the two;
//   reach  the service behind it: the Tranco rank (https://tranco-list.eu) of a domain we can trust, `trustedDomain`.

/** Stars at which usage is 1 (10^5.5 ≈ 316,000), downloads a month at which it is 1 (10^8). */
const STARS_FULL = 5.5
const DOWNLOADS_FULL = 8
/** Ranks kept and scored: rank 1 is reach 1, rank 100,000 is reach 0. */
export const KEEP_RANKS = 100_000
const RANK_DEPTH = Math.log10(KEEP_RANKS)

const round = n => Math.round(n * 1000) / 1000
const lg = n => (typeof n === 'number' && n > 0 ? Math.log10(1 + n) : 0)

/** Usage from stars and monthly downloads: the larger of the two, each log-scaled to 0…1. */
export function usageScore(stars, downloads) {
  return round(Math.min(1, Math.max(lg(stars) / STARS_FULL, lg(downloads) / DOWNLOADS_FULL)))
}

/** Reach from a Tranco rank (1 = the most visited domain): 1 − log10(rank)/5, 0 beyond the top 100,000. */
export function reachScore(rank) {
  if (typeof rank !== 'number' || rank < 1 || rank > KEEP_RANKS) return 0
  return round(Math.max(0, 1 - Math.log10(rank) / RANK_DEPTH))
}

/** The score and its parts. */
export function popularityOf(p) {
  const usage = usageScore(p.stars, p.downloads)
  const reach = reachScore(p.rank)
  return { stars: p.stars ?? null, downloads: p.downloads ?? null, domain: p.domain ?? null, rank: p.rank ?? null, usage, reach, popularity: Math.max(usage, reach) }
}

/** Suffixes where anyone gets a name: their rank is the host's, never a customer's. */
export const SHARED_HOSTS = new Set([
  'vercel.app', 'netlify.app', 'lovable.app', 'workers.dev', 'pages.dev', 'onrender.com', 'herokuapp.com', 'fly.dev', 'replit.app', 'repl.co',
  'github.io', 'gitlab.io', 'azurewebsites.net', 'azurecontainerapps.io', 'cloudfront.net', 'appspot.com', 'web.app', 'firebaseapp.com',
  'ngrok.io', 'ngrok-free.app', 'ngrok.app', 'run.app', 'railway.app', 'up.railway.app', 'deno.dev', 'glitch.me', 'supabase.co', 'modal.run',
  'smithery.ai', 'mcp.run', 'blaxel.ai', 'trycloudflare.com', 'amazonaws.com', 'cloudflareworkers.com', 'render.com', 'koyeb.app', 'zeabur.app',
  'pythonanywhere.com', 'streamlit.app', 'hf.space', 'githubusercontent.com',
])
/** Second levels that are not a registrable domain on their own (co.uk). */
const PUBLIC_SECOND = /^(co|com|net|org|gov|edu|ac|or|ne|go)\.[a-z]{2}$/

/** A domain's rank: the name itself, else its parents up to the registrable domain (never a shared host). */
export function rankOf(domain, ranks) {
  if (!domain) return null
  const labels = domain.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean)
  for (let i = 0; labels.length - i >= 2; i++) {
    const d = labels.slice(i).join('.')
    if (SHARED_HOSTS.has(d) || PUBLIC_SECOND.test(d)) return null
    const r = ranks(d)
    if (typeof r === 'number' && r > 0) return { domain: d, rank: r }
  }
  return null
}

export function hostOf(u) {
  if (typeof u !== 'string' || !u) return null
  try {
    const x = new URL(u)
    return x.protocol === 'https:' || x.protocol === 'http:' ? x.hostname.toLowerCase() : null
  } catch {
    return null
  }
}

/**
 * The service domain we trust for an entry: a registry entry's verified namespace (com.notion/… → notion.com; never
 * io.github.*, never a name without a namespace), or our setup's / a team file's `serviceDomain`, else its
 * `websiteUrl`. Never a domain from a description or the address of an unverified entry.
 */
export function trustedDomain(m) {
  if (m.source === 'dreamshift' || m.source === 'team') return (typeof m.serviceDomain === 'string' && m.serviceDomain ? m.serviceDomain.toLowerCase() : null) ?? hostOf(m.websiteUrl)
  const ns = (m.registryName ?? '').split('/')[0].toLowerCase()
  if (!ns.includes('.') || ns.startsWith('io.github.')) return null
  return ns.split('.').reverse().join('.')
}

/** "npm:<name>" / "pypi:<name>" of a run spec's package (the only two registries with download counts). */
export function packageKey(pkg) {
  if (!pkg || typeof pkg.name !== 'string' || !pkg.name) return null
  if (pkg.type === 'npm') return `npm:${pkg.name}`
  if (pkg.type === 'pypi') return `pypi:${pkg.name.toLowerCase().replace(/[-_.]+/g, '-')}`
  return null
}

/** "owner/repo" (lower case) of a GitHub repository address. */
export function repoKey(url) {
  if (typeof url !== 'string') return null
  const m = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/#?].*)?$/i.exec(url.trim())
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null
}
