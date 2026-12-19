// The one connector catalog on the Connectors page (docs/connectors-catalog.md, "The Connectors page"): what
// GET /api/connectors/catalog answers, how the page names sources and sign-in kinds, how it groups results, and what
// the connect form asks for. Everything here reads the entry's manifest data (source, auth, vars, accounts);
// nothing names a service. The page is web/ConnectorCatalog.tsx; the iPhone and Android apps follow the same rules.

import type { BriefEntry } from "./connectorCatalog.ts";

/** One entry of the catalog, as the server answers it (server/connectorcatalog.ts `CatalogEntry`). */
export type CatalogItem = {
  /** What Connect takes: the manifest id (built-in, team) or the registry name (registry). */
  id: string;
  /** The connector's default name. */
  name: string;
  title: string;
  about: string;
  publisher: { name?: string; domain?: string } | null;
  icon: string | null;
  category: string;
  /** dreamshift (set up by Dreamshift) | team | github (GitHub's MCP Registry) | registry (the official MCP Registry) | url */
  source: string;
  auth: { kind: string; keys: CatalogKey[]; provider?: string };
  vars: CatalogVar[];
  accounts: boolean;
  tools: number | null;
  connected: string[];
  featured?: number;
  /** The service's popularity (GitHub stars), when the source says. */
  stars?: number;
  registryName?: string;
  note?: string;
  /** Where it runs, when the server says (the manifest's `server`: an address or a package). */
  server?: { transport?: string; url?: string; package?: { type?: string; name?: string } };
};
export type CatalogKey = { name: string; label?: string; help?: string; url?: string; shared?: boolean };
export type CatalogVar = { name: string; label?: string; help?: string; required?: boolean; default?: string | null };
export type Facets = { source: Record<string, number>; kind: Record<string, number>; category: Record<string, number> };
export type CatalogAnswer = { total: number; facets: Facets; featured: CatalogItem[]; entries: CatalogItem[]; next: string | null; indexing: boolean; warning?: string };
export type Filters = { source: string[]; kind: string[]; category: string[] };
export const NO_FILTERS: Filters = { source: [], kind: [], category: [] };

/** The catalog's address for a search, its filters and a page (`cursor` from the answer's `next`). */
export function catalogUrl(q: string, f: Filters, cursor?: string | null): string {
  const p = new URLSearchParams();
  if (q.trim()) p.set("q", q.trim());
  if (f.source.length) p.set("source", f.source.join(","));
  if (f.kind.length) p.set("kind", f.kind.join(","));
  if (f.category.length) p.set("category", f.category.join(","));
  if (cursor) p.set("cursor", cursor);
  const s = p.toString();
  return `/api/connectors/catalog${s ? `?${s}` : ""}`;
}

/** Turns one value of a filter on or off. */
export const toggleFilter = (f: Filters, dim: keyof Filters, value: string): Filters => ({ ...f, [dim]: f[dim].includes(value) ? f[dim].filter((v) => v !== value) : [...f[dim], value] });
export const filtersOn = (f: Filters) => f.source.length + f.kind.length + f.category.length;

// The words of every app (the phones show the same; English keys, translated where they show).
// Sources are data and neutral: the filter's chips and the badges come from the keys of the answer's `facets.source`;
// this map only gives the known ones their words, their one-line note and an order. No source is called tested or
// checked, none gets a warning colour: every entry carries the same "No guarantee" line (`NO_GUARANTEE`).
export type SourceInfo = { id: string; label: string; note: string };
export const SOURCE_LABELS: Record<string, { label: string; note: string }> = {
  dreamshift: { label: "Set up by Dreamshift", note: "Set up by Dreamshift: how this server signs in and runs here." }, // i18n-ignore
  team: { label: "Your team", note: "Added by your team." }, // i18n-ignore
  github: { label: "GitHub's MCP Registry", note: "From GitHub's MCP Registry. GitHub picks its entries (partners and the community) and sorts them by stars; it does not check them for security." }, // i18n-ignore
  registry: { label: "Official MCP Registry", note: "From the official MCP Registry. Anyone can publish there; it only checks who owns the name." }, // i18n-ignore
  url: { label: "Your address", note: "An address you added." }, // i18n-ignore
};
/** The line every detail sheet and connect form shows, whatever the source. */
export const NO_GUARANTEE = "No guarantee: Dreamshift does not check connectors. Connect only what you trust."; // i18n-ignore
/** The sources whose entries come only with a search (or when picked): shown after the others, in a group of their own. */
export const SEARCH_ONLY_SOURCES = new Set(["registry"]);
/** Sources set up on this side (by Dreamshift or the team): Connect may go in one click when nothing is asked. */
const SET_UP_HERE = new Set(["dreamshift", "team"]);
/** Sign-in kinds (`auth.kind`), short. */
export const KINDS: { id: string; label: string; about: string }[] = [
  { id: "oauth", label: "Sign-in", about: "Sign in in the browser" }, // i18n-ignore
  { id: "cimd", label: "Sign-in", about: "Sign in in the browser" }, // i18n-ignore
  { id: "key", label: "API key", about: "A key you make at the service" }, // i18n-ignore
  { id: "oauth-app", label: "Own app", about: "An OAuth app of your own: its client id and secret, then the sign-in" }, // i18n-ignore
  { id: "account", label: "Account", about: "Your account's address, then the provider's sign-in" }, // i18n-ignore
  { id: "none", label: "No sign-in", about: "Nothing to sign in to" }, // i18n-ignore
];
/** Categories (the manifest's `category`), in the filter's order. */
export const CATEGORIES: { id: string; label: string }[] = [
  { id: "work", label: "Mail, chat and files" }, // i18n-ignore
  { id: "tasks", label: "Projects and docs" }, // i18n-ignore
  { id: "code", label: "Code and dev tools" }, // i18n-ignore
  { id: "cloud", label: "Hosting and databases" }, // i18n-ignore
  { id: "sales", label: "Sales, marketing and support" }, // i18n-ignore
  { id: "money", label: "Payments" }, // i18n-ignore
  { id: "data", label: "Analytics and monitoring" }, // i18n-ignore
  { id: "design", label: "Design, sites and media" }, // i18n-ignore
  { id: "web", label: "Search and web" }, // i18n-ignore
  { id: "auto", label: "Automation" }, // i18n-ignore
  { id: "other", label: "Other" }, // i18n-ignore
];

/** The source an entry counts under (a key of `facets.source`). */
export const sourceOf = (e: Pick<CatalogItem, "source">): string => e.source || "dreamshift";
/** A source's words and note; an unknown key shows with its own name and the plain "No guarantee" line only. */
export function sourceLabel(id: string): SourceInfo {
  const known = SOURCE_LABELS[id];
  return { id, label: known?.label ?? id.charAt(0).toUpperCase() + id.slice(1), note: known?.note ?? "" };
}
export const sourceInfo = (e: Pick<CatalogItem, "source">) => sourceLabel(sourceOf(e));
/** Set up by Dreamshift or the team (not an entry of a registry or an address). */
export const setUpHere = (e: Pick<CatalogItem, "source">) => SET_UP_HERE.has(sourceOf(e));

/** Every source key: the known ones in their order, then whatever else the facets name. */
export function sourceKeys(facets: Facets | null): string[] {
  const known = Object.keys(SOURCE_LABELS);
  const seen = Object.keys(facets?.source ?? {});
  return [...known, ...seen.filter((k) => !known.includes(k))];
}
export const kindInfo = (kind: string) => KINDS.find((k) => k.id === kind) ?? KINDS[KINDS.length - 1];
export const categoryLabel = (id: string) => CATEGORIES.find((c) => c.id === id)?.label ?? id;

/** The filter's rows of one dimension: every value the facet counts, in the list's order, the picked ones always. */
export function facetRows(dim: keyof Filters, facets: Facets | null, picked: string[]): { id: string; label: string; n: number }[] {
  const counts = facets?.[dim] ?? {};
  const base: { id: string; label: string }[] = dim === "source" ? sourceKeys(facets).map(sourceLabel) : dim === "category" ? CATEGORIES : KINDS.filter((k) => k.id !== "cimd");
  const rows = base.map((b) => ({ id: b.id, label: b.label, n: counts[b.id] ?? 0 }));
  // Sign-in through the server's own client document counts as a sign-in.
  if (dim === "kind") for (const r of rows) if (r.id === "oauth") r.n += counts.cimd ?? 0;
  // Values the list does not know (a new category) still show.
  for (const [id, n] of Object.entries(counts)) if (!rows.some((r) => r.id === id) && !(dim === "kind" && id === "cimd")) rows.push({ id, label: id, n });
  return rows.filter((r) => r.n > 0 || picked.includes(r.id));
}
/** A picked sign-in filter "oauth" also asks for cimd (one row, "Sign-in"). */
export const kindQuery = (f: Filters): Filters => (f.kind.includes("oauth") && !f.kind.includes("cimd") ? { ...f, kind: [...f.kind, "cimd"] } : f);

export type ResultGroup = { id: "connected" | "main" | "registry"; title: string; entries: CatalogItem[] };
/** The results in their groups: connected, then the rest in the server's order (by popularity), then the official MCP
 *  Registry's entries (they come only with a search or when picked) in a group of their own. */
export function groupResults(entries: CatalogItem[], searching: boolean): ResultGroup[] {
  const groups: ResultGroup[] = [
    { id: "connected", title: "Connected", entries: [] }, // i18n-ignore
    { id: "main", title: searching ? "Results" : "Popular", entries: [] }, // i18n-ignore
    { id: "registry", title: "Official MCP Registry", entries: [] }, // i18n-ignore
  ];
  for (const e of entries) groups[e.connected.length ? 0 : SEARCH_ONLY_SOURCES.has(sourceOf(e)) ? 2 : 1].entries.push(e);
  return groups.filter((g) => g.entries.length);
}
/** Stars, short: 950, 1.2k, 34k (the person's locale). */
export const starsText = (n: number, locale?: string) => new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(n);
/** Appends a next page, without an entry twice. */
export const appendPage = (have: CatalogItem[], more: CatalogItem[]) => [...have, ...more.filter((m) => !have.some((h) => h.id === m.id))];

/** What an entry's connect form asks for, from its manifest only. */
export type FormSpec = { keys: CatalogKey[]; vars: CatalogVar[]; account: boolean; email: boolean; clientApp: boolean };
export function formOf(e: CatalogItem): FormSpec {
  return { keys: e.auth.keys, vars: e.vars, account: e.accounts, email: e.auth.kind === "account", clientApp: e.auth.kind === "oauth-app" };
}
/** Connect can go at once (one click, no form): nothing to fill in, and set up by Dreamshift or the team. An entry of a
 *  registry or an address opens its sheet first, so its source and "No guarantee" are read before it connects. */
export function oneClick(e: CatalogItem): boolean {
  const f = formOf(e);
  return !f.keys.length && !f.vars.some((v) => v.required && !v.default) && !f.account && !f.email && !f.clientApp && setUpHere(e);
}
/** The level a new connector starts at: one not set up here starts at "Asks you" where that exists (a shared server),
 *  the person picks otherwise in the form; else "Fills at once". */
export const startLevel = (e: Pick<CatalogItem, "source">, approvalPossible: boolean): "free" | "approval" => (approvalPossible && !setUpHere(e) ? "approval" : "free");

export type FormValues = { keys: Record<string, string>; vars: Record<string, string>; account: string; email: string; clientId: string; clientSecret: string; level: "free" | "approval" | "never" };
export const emptyForm = (e: CatalogItem, level: FormValues["level"]): FormValues => ({
  keys: {},
  vars: Object.fromEntries(e.vars.filter((v) => v.default).map((v) => [v.name, v.default as string])),
  account: "",
  email: "",
  clientId: "",
  clientSecret: "",
  level,
});
/** POST /api/connectors/connect's body: only what is filled in (the server says what is still missing). */
export function connectBody(e: Pick<CatalogItem, "id">, v: FormValues): Record<string, unknown> {
  const keys = Object.fromEntries(Object.entries(v.keys).filter(([, x]) => x.trim()));
  const vars = Object.fromEntries(Object.entries(v.vars).map(([k, x]) => [k, x.trim()]).filter(([, x]) => x));
  return {
    id: e.id,
    ...(v.account.trim() ? { account: v.account.trim().toLowerCase() } : {}),
    ...(v.email.trim() ? { email: v.email.trim() } : {}),
    ...(Object.keys(keys).length ? { keys } : {}),
    ...(Object.keys(vars).length ? { vars } : {}),
    ...(v.clientId.trim() ? { clientId: v.clientId.trim() } : {}),
    ...(v.clientSecret ? { clientSecret: v.clientSecret } : {}),
    ...(v.level !== "free" ? { level: v.level } : {}),
  };
}
/** What a 400 of Connect says is missing: key and value names, and the OAuth app's client id. */
export type Missing = { keys: string[]; vars: string[]; clientId: boolean };
export function missingOf(data: unknown): Missing | null {
  const m = data && typeof data === "object" ? (data as Record<string, unknown>).missing : null;
  if (!m || typeof m !== "object") return null;
  const o = m as Record<string, unknown>;
  const names = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  return { keys: names(o.keys), vars: names(o.vars), clientId: o.clientId === true };
}
/** An entry for what Connect's plan named (a pasted address): its keys and values by name, its sign-in kind. */
export function entryOfPlan(input: string, data: unknown): CatalogItem {
  const plan = (data && typeof data === "object" ? (data as Record<string, unknown>).plan : null) as { name?: string; kind?: string; keys?: string[]; vars?: string[] } | null;
  let host = input;
  try {
    host = new URL(input).host;
  } catch {
    // not an address
  }
  return {
    id: input,
    name: plan?.name ?? host,
    title: plan?.name ?? host,
    about: input,
    publisher: null,
    icon: null,
    category: "other",
    source: "url",
    auth: { kind: plan?.kind ?? "none", keys: (plan?.keys ?? []).map((name) => ({ name })) },
    vars: (plan?.vars ?? []).map((name) => ({ name, required: true })),
    accounts: false,
    tools: null,
    connected: [],
  };
}
/** A pasted address or manifest: https only (Connect takes it as `id`). */
export const isAddress = (s: string) => /^https:\/\/[^\s]+$/i.test(s.trim());

/** Where it runs, when the entry says: a remote server's host, or a package run on this side. */
export function whereItRuns(e: CatalogItem): { remote: boolean; text: string } | null {
  const s = e.server;
  if (s?.url) {
    try {
      return { remote: true, text: new URL(s.url).host };
    } catch {
      return { remote: true, text: s.url };
    }
  }
  if (s?.package?.name) return { remote: false, text: `${s.package.type ?? "package"} ${s.package.name}` };
  return null;
}

/** The agent brief's entry ("Do it for me", web/connectorCatalog.ts `connectPrompt`), from the manifest. */
export function briefOf(e: CatalogItem): BriefEntry {
  const how: BriefEntry["how"] = e.auth.kind === "key" ? "key" : e.auth.kind === "oauth-app" ? "app" : e.auth.kind === "account" ? "account" : e.auth.kind === "none" ? "none" : "login";
  return { id: e.name, title: e.title, add: e.id, how };
}
