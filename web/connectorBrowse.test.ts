import { test } from "node:test";
import assert from "node:assert/strict";
import {
  type CatalogItem,
  type Facets,
  NO_FILTERS,
  appendPage,
  briefOf,
  catalogUrl,
  connectBody,
  emptyForm,
  entryOfPlan,
  facetRows,
  groupResults,
  isAddress,
  kindQuery,
  NO_GUARANTEE,
  SOURCE_LABELS,
  missingOf,
  oneClick,
  setUpHere,
  sourceKeys,
  sourceLabel,
  sourceOf,
  starsText,
  startLevel,
  toggleFilter,
  whereItRuns,
} from "./connectorBrowse.ts";

const item = (over: Partial<CatalogItem> = {}): CatalogItem => ({
  id: "maps",
  name: "maps",
  title: "Maps",
  about: "",
  publisher: null,
  icon: null,
  category: "other",
  source: "dreamshift",
  auth: { kind: "none", keys: [] },
  vars: [],
  accounts: false,
  tools: null,
  connected: [],
  ...over,
});
const facets = (source: Record<string, number>): Facets => ({ source, kind: {}, category: {} });

test("the catalog address carries the search, the filters and the page", () => {
  assert.equal(catalogUrl("", NO_FILTERS), "/api/connectors/catalog");
  assert.equal(catalogUrl("  mail ", { source: ["github", "team"], kind: ["key"], category: [] }, "c2"), "/api/connectors/catalog?q=mail&source=github%2Cteam&kind=key&cursor=c2");
  const f = toggleFilter(NO_FILTERS, "kind", "oauth");
  assert.deepEqual(f.kind, ["oauth"]);
  assert.deepEqual(toggleFilter(f, "kind", "oauth").kind, []);
  assert.deepEqual(kindQuery(f).kind, ["oauth", "cimd"]);
});

test("sources are data and neutral: words from the map, an unknown key with its own name", () => {
  assert.equal(sourceOf({ source: "github" }), "github");
  assert.equal(sourceOf({ source: "" }), "dreamshift");
  assert.equal(sourceLabel("github").label, "GitHub's MCP Registry");
  assert.equal(sourceLabel("registry").label, "Official MCP Registry");
  assert.deepEqual(sourceLabel("brandnew"), { id: "brandnew", label: "Brandnew", note: "" });
  // Nothing is called tested, verified or checked (only "does not check" in the notes).
  for (const v of Object.values(SOURCE_LABELS)) assert.doesNotMatch(`${v.label} ${v.note}`, /\btested\b|\bverified\b|\bchecked\b/i);
  assert.match(NO_GUARANTEE, /No guarantee/);
  const fx = facets({ dreamshift: 14, team: 2, github: 300, registry: 900, brandnew: 4 });
  assert.deepEqual(sourceKeys(fx), ["dreamshift", "team", "github", "registry", "url", "brandnew"]);
  // Filter rows: only what has entries (or is picked), new keys included.
  assert.deepEqual(facetRows("source", fx, []).map((r) => r.id), ["dreamshift", "team", "github", "registry", "brandnew"]);
  assert.deepEqual(facetRows("source", fx, ["url"]).map((r) => r.id), ["dreamshift", "team", "github", "registry", "url", "brandnew"]);
});

test("groups: connected, the rest by the server's order, then the official MCP Registry's", () => {
  const groups = groupResults(
    [item({ id: "a", source: "github" }), item({ id: "b", connected: ["b"] }), item({ id: "c", source: "registry" }), item({ id: "d" }), item({ id: "e", source: "registry", connected: ["e"] })],
    true,
  );
  assert.deepEqual(groups.map((g) => [g.id, g.title, g.entries.map((e) => e.id)]), [
    ["connected", "Connected", ["b", "e"]],
    ["main", "Results", ["a", "d"]],
    ["registry", "Official MCP Registry", ["c"]],
  ]);
  assert.equal(groupResults([item()], false)[0].title, "Popular");
  assert.deepEqual(appendPage([item({ id: "a" })], [item({ id: "a" }), item({ id: "z" })]).map((e) => e.id), ["a", "z"]);
  assert.equal(starsText(950, "en"), "950");
  assert.equal(starsText(12345, "en"), "12.3K");
});

test("one click only when nothing is asked and it is set up by Dreamshift or the team", () => {
  assert.equal(oneClick(item()), true);
  assert.equal(oneClick(item({ source: "team" })), true);
  assert.equal(oneClick(item({ auth: { kind: "key", keys: [{ name: "API_KEY" }] } })), false);
  assert.equal(oneClick(item({ vars: [{ name: "REGION", required: true }] })), false);
  assert.equal(oneClick(item({ vars: [{ name: "REGION", required: true, default: "eu" }] })), true);
  assert.equal(oneClick(item({ source: "github" })), false);
  assert.equal(setUpHere({ source: "registry" }), false);
  assert.equal(startLevel({ source: "github" }, true), "approval");
  assert.equal(startLevel({ source: "github" }, false), "free");
  assert.equal(startLevel({ source: "dreamshift" }, true), "free");
});

test("the connect body holds only what is filled in", () => {
  const e = item({ vars: [{ name: "REGION", default: "eu" }] });
  assert.deepEqual(connectBody(e, emptyForm(e, "free")), { id: "maps", vars: { REGION: "eu" } });
  const v = { ...emptyForm(e, "approval"), account: " Work ", keys: { API_KEY: "k", EMPTY: " " }, clientId: " id ", clientSecret: "s" };
  assert.deepEqual(connectBody(e, v), { id: "maps", account: "work", keys: { API_KEY: "k" }, vars: { REGION: "eu" }, clientId: "id", clientSecret: "s", level: "approval" });
});

test("a 400 names what is missing; a pasted address becomes an entry of its own", () => {
  assert.equal(missingOf({ error: "x" }), null);
  assert.deepEqual(missingOf({ missing: { keys: ["API_KEY", 3], vars: ["REGION"], clientId: true } }), { keys: ["API_KEY"], vars: ["REGION"], clientId: true });
  const e = entryOfPlan("https://mcp.example.com/mcp", { plan: { name: "example", kind: "key", keys: ["TOKEN"] } });
  assert.equal(e.title, "example");
  assert.equal(e.source, "url");
  assert.deepEqual(e.auth, { kind: "key", keys: [{ name: "TOKEN" }] });
  assert.equal(entryOfPlan("https://mcp.example.com/mcp", {}).title, "mcp.example.com");
  assert.equal(isAddress("https://mcp.example.com/mcp"), true);
  assert.equal(isAddress("http://mcp.example.com"), false);
});

test("the agent brief and where it runs come from the entry", () => {
  assert.deepEqual(briefOf(item({ id: "io.example/maps", name: "maps", auth: { kind: "oauth-app", keys: [] } })), { id: "maps", title: "Maps", add: "io.example/maps", how: "app" });
  assert.equal(briefOf(item({ auth: { kind: "cimd", keys: [] } })).how, "login");
  assert.equal(whereItRuns(item()), null);
  assert.deepEqual(whereItRuns(item({ server: { url: "https://mcp.example.com/sse" } })), { remote: true, text: "mcp.example.com" });
  assert.deepEqual(whereItRuns(item({ server: { package: { type: "npm", name: "@example/mcp" } } })), { remote: false, text: "npm @example/mcp" });
});
