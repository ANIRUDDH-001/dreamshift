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

// The rule itself is the kit's (kit/lib/popularity.mjs), shared with kit/scripts/featured-suggest.mjs.
export { KEEP_RANKS, SHARED_HOSTS, hostOf, packageKey, popularityOf, rankOf, reachScore, repoKey, trustedDomain, usageScore } from '../kit/lib/popularity.mjs';
export type { Parts, Scored } from '../kit/lib/popularity.mjs';
import { KEEP_RANKS } from '../kit/lib/popularity.mjs';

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
    return this.opts.sleep ? this.opts.sleep(ms) : new Promise<void>((r) => setTimeout(r, ms));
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
