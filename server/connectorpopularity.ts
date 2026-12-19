// How much an entry of the connector catalog is used (docs/connectors-catalog.md "Popularity"): one score from 0 to 1
// per entry, the larger of two parts, and never a bonus for being ours.
//   usage  how much the MCP server itself is used: its repository's GitHub stars and its package's monthly downloads
//          (npm, PyPI), each on a log scale, the larger of the two;
//   reach  how much the service behind it is used: the Tranco rank of its domain (https://tranco-list.eu), only a
//          domain we can trust: a verified registry namespace (never io.github.*), or for our setups and team files
//          their `websiteUrl` / `_meta.serviceDomain`. Never a domain from a description or an unverified address.
// The data comes from the network in the background and is kept in <data>/: the Tranco top 100,000 once a week
// (connector-tranco.txt), downloads and stars once a day (connector-popularity.json). No request waits for it; an
// entry without data scores 0 on that part. Never in tests (injected fetch only), off with TASKDESK_CONNECTOR_INDEX=off,
// and TASKDESK_TRANCO_URL=off leaves reach out (or names a CSV of "rank,domain" lines to use instead of Tranco's latest).
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './store.ts';

/** Stars at which usage is 1 (10^5.5 ≈ 316,000), downloads a month at which it is 1 (10^8). */
const STARS_FULL = 5.5;
const DOWNLOADS_FULL = 8;
/** Ranks kept and scored: rank 1 is reach 1, rank 100,000 is reach 0. */
export const KEEP_RANKS = 100_000;
const RANK_DEPTH = Math.log10(KEEP_RANKS);

const round = (n: number) => Math.round(n * 1000) / 1000;
const lg = (n: number | null | undefined) => (typeof n === 'number' && n > 0 ? Math.log10(1 + n) : 0);

/** Usage from stars and monthly downloads: the larger of the two, each log-scaled to 0…1. */
export function usageScore(stars: number | null | undefined, downloads: number | null | undefined): number {
  return round(Math.min(1, Math.max(lg(stars) / STARS_FULL, lg(downloads) / DOWNLOADS_FULL)));
}

/** Reach from a Tranco rank (1 = the most visited domain): 1 − log10(rank)/5, 0 beyond the top 100,000. */
export function reachScore(rank: number | null | undefined): number {
  if (typeof rank !== 'number' || rank < 1 || rank > KEEP_RANKS) return 0;
  return round(Math.max(0, 1 - Math.log10(rank) / RANK_DEPTH));
}

export type Parts = { stars: number | null; downloads: number | null; domain: string | null; rank: number | null; usage: number; reach: number; popularity: number };

/** The score and its parts. */
export function popularityOf(p: { stars?: number | null; downloads?: number | null; domain?: string | null; rank?: number | null }): Parts {
  const usage = usageScore(p.stars, p.downloads);
  const reach = reachScore(p.rank);
  return { stars: p.stars ?? null, downloads: p.downloads ?? null, domain: p.domain ?? null, rank: p.rank ?? null, usage, reach, popularity: Math.max(usage, reach) };
}

// --- Which domain, and its rank ------------------------------------------------------------------------------------

/** Suffixes where anyone gets a name: their rank is the host's, never a customer's. */
export const SHARED_HOSTS = new Set([
  'vercel.app', 'netlify.app', 'lovable.app', 'workers.dev', 'pages.dev', 'onrender.com', 'herokuapp.com', 'fly.dev', 'replit.app', 'repl.co',
  'github.io', 'gitlab.io', 'azurewebsites.net', 'azurecontainerapps.io', 'cloudfront.net', 'appspot.com', 'web.app', 'firebaseapp.com',
  'ngrok.io', 'ngrok-free.app', 'ngrok.app', 'run.app', 'railway.app', 'up.railway.app', 'deno.dev', 'glitch.me', 'supabase.co', 'modal.run',
  'smithery.ai', 'mcp.run', 'blaxel.ai', 'trycloudflare.com', 'amazonaws.com', 'cloudflareworkers.com', 'render.com', 'koyeb.app', 'zeabur.app',
  'pythonanywhere.com', 'streamlit.app', 'hf.space', 'githubusercontent.com',
]);
/** Second levels that are not a registrable domain on their own (co.uk). */
const PUBLIC_SECOND = /^(co|com|net|org|gov|edu|ac|or|ne|go)\.[a-z]{2}$/;

/** A domain's rank: the name itself, else its parents up to the registrable domain (never a shared host). */
export function rankOf(domain: string | null | undefined, ranks: (d: string) => number | null | undefined): { domain: string; rank: number } | null {
  if (!domain) return null;
  const labels = domain.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  for (let i = 0; labels.length - i >= 2; i++) {
    const d = labels.slice(i).join('.');
    if (SHARED_HOSTS.has(d) || PUBLIC_SECOND.test(d)) return null;
    const r = ranks(d);
    if (typeof r === 'number' && r > 0) return { domain: d, rank: r };
  }
  return null;
}

export const hostOf = (u: unknown): string | null => {
  if (typeof u !== 'string' || !u) return null;
  try {
    const x = new URL(u);
    return x.protocol === 'https:' || x.protocol === 'http:' ? x.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
};

/** What we know of an entry to score it (a manifest of the kit, or of the index). */
export type Scored = {
  source?: string;
  registryName?: string;
  publisher?: { name?: string; domain?: string } | null;
  websiteUrl?: string;
  serviceDomain?: string;
};

/**
 * The service domain we trust for an entry: a registry entry's verified namespace (com.notion/… → notion.com; never
 * io.github.*, never a name without a namespace), or our setup's / a team file's `serviceDomain`, else its `websiteUrl`.
 */
export function trustedDomain(m: Scored): string | null {
  if (m.source === 'dreamshift' || m.source === 'team') return (typeof m.serviceDomain === 'string' && m.serviceDomain ? m.serviceDomain.toLowerCase() : null) ?? hostOf(m.websiteUrl);
  const ns = (m.registryName ?? '').split('/')[0].toLowerCase();
  if (!ns.includes('.') || ns.startsWith('io.github.')) return null;
  return ns.split('.').reverse().join('.');
}

/** "npm:<name>" / "pypi:<name>" of a run spec's package (the only two registries with download counts). */
export function packageKey(pkg: unknown): string | null {
  const p = pkg as { type?: unknown; name?: unknown } | null | undefined;
  if (!p || typeof p.name !== 'string' || !p.name) return null;
  if (p.type === 'npm') return `npm:${p.name}`;
  if (p.type === 'pypi') return `pypi:${p.name.toLowerCase().replace(/[-_.]+/g, '-')}`;
  return null;
}

/** "owner/repo" (lower case) of a GitHub repository address. */
export function repoKey(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const m = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/#?].*)?$/i.exec(url.trim());
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

// --- The data ------------------------------------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60_000;
export const TRANCO_MS = 7 * DAY_MS;
export const COUNTS_MS = DAY_MS;
const RETRY_MS = 60 * 60_000;
const TRANCO_LATEST = 'https://tranco-list.eu/api/lists/date/latest';
const TRANCO_DOWNLOAD = (id: string) => `https://tranco-list.eu/download/${encodeURIComponent(id)}/${KEEP_RANKS}`;
const NPM_POINT = 'https://api.npmjs.org/downloads/point/last-month/';
const PYPI_RECENT = (name: string) => `https://pypistats.org/api/packages/${encodeURIComponent(name)}/recent`;
const GITHUB_REPO = (repo: string) => `https://api.github.com/repos/${repo}`;
/** PyPI Stats asks for a gentle rate. */
const PYPI_GAP_MS = 1_000;
const TIMEOUT_MS = 30_000;

type Count = [n: number | null, at: number];
type Stored = { v: 1; trancoAt: number; trancoList: string | null; trancoTry: number; downloads: Record<string, Count>; stars: Record<string, Count> };

export type PopularityOpts = { dir?: string; fetch?: typeof fetch; now?: () => number; network?: boolean; sleep?: (ms: number) => Promise<void> };

/** Ranks, downloads and stars as the catalog reads them. */
export interface PopularityLookup {
  rank(domain: string): number | null;
  downloads(key: string): number | null;
  stars(repo: string): number | null;
}

export class PopularityData implements PopularityLookup {
  private ranks = new Map<string, number>();
  private s: Stored = { v: 1, trancoAt: 0, trancoList: null, trancoTry: 0, downloads: {}, stars: {} };
  private loaded: Promise<void> | null = null;
  private running: Promise<void> | null = null;
  private pending: { packages: Set<string>; repos: Set<string> } = { packages: new Set(), repos: new Set() };
  /** Goes up with every change (the catalog builds its rows again). */
  version = 0;
  private readonly dir: string;
  private readonly opts: PopularityOpts;
  constructor(opts: PopularityOpts = {}) {
    this.opts = opts;
    this.dir = opts.dir ?? DATA_DIR;
  }
  private get file() {
    return path.join(this.dir, 'connector-popularity.json');
  }
  private get trancoFile() {
    return path.join(this.dir, 'connector-tranco.txt');
  }
  private now() {
    return this.opts.now?.() ?? Date.now();
  }
  private network(): boolean {
    if (this.opts.network !== undefined) return this.opts.network;
    if (process.env.TASKDESK_CONNECTOR_INDEX === 'off' || process.env.TASKDESK_DEMO === '1') return false;
    return !!this.opts.fetch || !process.env.NODE_TEST_CONTEXT;
  }

  rank(domain: string): number | null {
    return this.ranks.get(domain) ?? null;
  }
  downloads(key: string): number | null {
    return this.s.downloads[key]?.[0] ?? null;
  }
  stars(repo: string): number | null {
    return this.s.stars[repo]?.[0] ?? null;
  }

  load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const j = JSON.parse(await fs.promises.readFile(this.file, 'utf8')) as Stored;
        if (j?.v === 1) this.s = { ...this.s, ...j, downloads: j.downloads ?? {}, stars: j.stars ?? {} };
      } catch {}
      try {
        this.setRanks(await fs.promises.readFile(this.trancoFile, 'utf8'));
      } catch {}
      this.version++;
    })();
    return this.loaded;
  }

  /** "rank,domain" lines (Tranco's CSV) or one domain per line in rank order (our file). */
  private setRanks(text: string) {
    const ranks = new Map<string, number>();
    let n = 0;
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const comma = t.indexOf(',');
      const rank = comma > 0 ? Number(t.slice(0, comma)) : ++n;
      const domain = (comma > 0 ? t.slice(comma + 1) : t).toLowerCase();
      if (!Number.isInteger(rank) || rank < 1 || rank > KEEP_RANKS || !/^[a-z0-9.-]+$/.test(domain)) continue;
      if (!ranks.has(domain)) ranks.set(domain, rank);
    }
    this.ranks = ranks;
  }

  /** Asks for the data of these packages and repositories, and fetches what is due in the background. */
  ensure(want: { packages?: Iterable<string>; repos?: Iterable<string> } = {}): void {
    for (const p of want.packages ?? []) this.pending.packages.add(p);
    for (const r of want.repos ?? []) this.pending.repos.add(r);
    void this.load()
      .then(() => {
        if (this.due()) void this.refresh().catch(() => {});
      })
      .catch(() => {});
  }

  private trancoUrl(): string | null | 'latest' {
    const v = process.env.TASKDESK_TRANCO_URL?.trim();
    if (v === 'off') return null;
    if (v) return /^https:\/\//.test(v) ? v : null;
    return 'latest';
  }

  private stale(c: Count | undefined) {
    return !c || this.now() - c[1] >= COUNTS_MS;
  }

  /** Whether anything is due: the Tranco list after a week (an hour after a failed try), a count after a day. */
  due(): boolean {
    if (!this.network() || this.running) return false;
    const now = this.now();
    if (this.trancoUrl() && now - this.s.trancoAt >= TRANCO_MS && now - this.s.trancoTry >= RETRY_MS) return true;
    for (const p of this.pending.packages) if (this.stale(this.s.downloads[p])) return true;
    for (const r of this.pending.repos) if (this.stale(this.s.stars[r])) return true;
    return false;
  }

  refresh(): Promise<void> {
    if (this.running) return this.running;
    if (!this.network()) return Promise.resolve();
    this.running = this.fetchNow().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private get f(): typeof fetch {
    return this.opts.fetch ?? fetch;
  }
  private async getJson(url: string): Promise<unknown> {
    const r = await this.f(url, { headers: { accept: 'application/json', 'user-agent': 'dreamshift-connector-catalog' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${r.status}`), { status: r.status });
    return r.json();
  }
  private sleep(ms: number) {
    return this.opts.sleep ? this.opts.sleep(ms) : new Promise<void>((r) => setTimeout(r, ms).unref());
  }

  private async fetchNow(): Promise<void> {
    await this.load();
    const now = this.now();
    const tranco = this.trancoUrl();
    if (tranco && now - this.s.trancoAt >= TRANCO_MS && now - this.s.trancoTry >= RETRY_MS) {
      this.s.trancoTry = now;
      try {
        await this.fetchTranco(tranco);
      } catch (e) {
        console.log(`[connector-popularity] Tranco list not fetched, keeping the last one: ${(e as Error).message}`);
      }
    }
    await this.fetchDownloads().catch((e) => console.log(`[connector-popularity] downloads: ${(e as Error).message}`));
    await this.fetchStars().catch((e) => console.log(`[connector-popularity] stars: ${(e as Error).message}`));
    this.version++;
    await this.save();
  }

  private async fetchTranco(where: string) {
    let url = where;
    let list = where;
    if (where === 'latest') {
      const j = (await this.getJson(TRANCO_LATEST)) as { list_id?: unknown; available?: unknown };
      if (typeof j?.list_id !== 'string' || !/^[A-Z0-9]{1,20}$/i.test(j.list_id)) throw new Error('no list id');
      url = TRANCO_DOWNLOAD(j.list_id);
      list = j.list_id;
    }
    const r = await this.f(url, { signal: AbortSignal.timeout(120_000) });
    if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
    const text = await r.text();
    this.setRanks(text);
    if (this.ranks.size < 1000) throw new Error(`only ${this.ranks.size} domains`);
    // Kept as one domain per line in rank order (about 1.5 MB).
    const lines = [...this.ranks.entries()].sort((a, b) => a[1] - b[1]).map(([d]) => d);
    await fs.promises.mkdir(this.dir, { recursive: true });
    const tmp = `${this.trancoFile}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, `${lines.join('\n')}\n`);
    await fs.promises.rename(tmp, this.trancoFile);
    this.s.trancoAt = this.now();
    this.s.trancoList = list;
  }

  private async fetchDownloads() {
    const due = [...this.pending.packages].filter((p) => this.stale(this.s.downloads[p]));
    const npm = due.filter((p) => p.startsWith('npm:')).map((p) => p.slice(4));
    const pypi = due.filter((p) => p.startsWith('pypi:')).map((p) => p.slice(5));
    const at = this.now();
    // npm: unscoped names 128 at a time (its bulk form), scoped ones each on its own.
    const plain = npm.filter((n) => !n.startsWith('@'));
    for (let i = 0; i < plain.length; i += 128) {
      const batch = plain.slice(i, i + 128);
      try {
        const j = (await this.getJson(NPM_POINT + batch.map(encodeURIComponent).join(','))) as Record<string, unknown>;
        for (const n of batch) {
          const v = batch.length === 1 ? j : (j?.[n] as Record<string, unknown> | null);
          this.s.downloads[`npm:${n}`] = [typeof v?.downloads === 'number' ? v.downloads : null, at];
        }
      } catch {
        for (const n of batch) this.s.downloads[`npm:${n}`] = [this.s.downloads[`npm:${n}`]?.[0] ?? null, at];
      }
    }
    for (const n of npm.filter((x) => /^@[a-z0-9._~-]+\/[a-z0-9._~-]+$/i.test(x))) {
      try {
        const j = (await this.getJson(NPM_POINT + n)) as Record<string, unknown>;
        this.s.downloads[`npm:${n}`] = [typeof j?.downloads === 'number' ? j.downloads : null, at];
      } catch {
        this.s.downloads[`npm:${n}`] = [this.s.downloads[`npm:${n}`]?.[0] ?? null, at];
      }
    }
    for (const [i, n] of pypi.entries()) {
      if (i) await this.sleep(PYPI_GAP_MS);
      try {
        const j = (await this.getJson(PYPI_RECENT(n))) as { data?: { last_month?: unknown } };
        this.s.downloads[`pypi:${n}`] = [typeof j?.data?.last_month === 'number' ? j.data.last_month : null, at];
      } catch (e) {
        this.s.downloads[`pypi:${n}`] = [this.s.downloads[`pypi:${n}`]?.[0] ?? null, at];
        if ((e as { status?: number }).status === 429) break;
      }
    }
  }

  /** Stars of repositories the GitHub list does not carry (our setups, team files): GitHub's API without a token. */
  private async fetchStars() {
    const at = this.now();
    for (const repo of [...this.pending.repos].filter((r) => this.stale(this.s.stars[r]))) {
      try {
        const j = (await this.getJson(GITHUB_REPO(repo))) as { stargazers_count?: unknown };
        this.s.stars[repo] = [typeof j?.stargazers_count === 'number' ? j.stargazers_count : null, at];
      } catch (e) {
        // Out of the 60 calls an hour without a token: the rest waits for the next round.
        if ((e as { status?: number }).status === 403 || (e as { status?: number }).status === 429) break;
        this.s.stars[repo] = [this.s.stars[repo]?.[0] ?? null, at];
      }
    }
  }

  private async save() {
    await fs.promises.mkdir(this.dir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(this.s));
    await fs.promises.rename(tmp, this.file);
  }
}

let shared: PopularityData | null = null;
export function popularityData(): PopularityData {
  shared ??= new PopularityData();
  return shared;
}
export function setPopularityData(p: PopularityData | null) {
  shared = p;
}
