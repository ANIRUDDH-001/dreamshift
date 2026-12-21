import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getDomain } from 'tldts';
import { type AutofillBehavior, type RankableItem, displayTitle, isLocalHost, rankMatches, registrableDomain, siteLabel, urlMatch } from './pwmatch.ts';

const CASES_PATH = path.resolve(import.meta.dirname, '../shared/passwords/pwmatch.cases.json');
const cases = JSON.parse(fs.readFileSync(CASES_PATH, 'utf8')) as {
  registrable: Array<{ host: string; want: string | null }>;
  urlMatch: Array<{ name: string; item: string; page: string; behavior?: AutofillBehavior; allowLocal?: boolean; want: number }>;
  rank: Array<{ name: string; page: string; appPkg?: string; items: RankableItem[]; want: string[] }>;
};

test('registrableDomain matches shared cases and tldts (ICANN + private PSL)', () => {
  for (const c of cases.registrable) {
    assert.equal(registrableDomain(c.host), c.want, `registrable(${JSON.stringify(c.host)})`);
    // Also cross-check against tldts directly for non-local hosts so our extracted psl.txt never drifts from tldts.
    if (c.host && !isLocalHost(c.host)) {
      const tldtsResult = getDomain(c.host.toLowerCase().replace(/\.$/, ''), { allowPrivateDomains: true }) || null;
      assert.equal(registrableDomain(c.host), tldtsResult, `psl.txt vs tldts for ${c.host}`);
    }
  }
});

test('urlMatch matches all shared cases', () => {
  for (const c of cases.urlMatch) {
    const got = urlMatch(c.item, c.page, { behavior: c.behavior, allowLocal: c.allowLocal ?? false });
    assert.equal(got, c.want, `${c.name}: urlMatch(${c.item}, ${c.page})`);
  }
});

test('rankMatches matches all shared ranking cases', () => {
  for (const c of cases.rank) {
    const got = rankMatches(c.items, c.page, { appPkg: c.appPkg }).map((x) => x.item.id);
    assert.deepEqual(got, c.want, c.name);
  }
});

test('rankMatches enforces mobile cap of 20 items', () => {
  const items: RankableItem[] = Array.from({ length: 30 }, (_, i) => ({
    id: `item-${String(i).padStart(2, '0')}`,
    title: `Login ${String(i).padStart(2, '0')}`,
    urls: ['https://example.com'],
    lastUsedAt: i * 100,
  }));
  const got = rankMatches(items, 'https://example.com', { limit: 20 });
  assert.equal(got.length, 20);
  assert.equal(got[0]?.item.id, 'item-29');
});

test('displayTitle and siteLabel match all shared cases', () => {
  const all = (cases as unknown as { displayTitle: { title: string; urls: string[]; want: string; site: string }[] }).displayTitle;
  assert.ok(all.length > 10);
  for (const c of all) {
    assert.equal(displayTitle(c.title, c.urls), c.want, `displayTitle(${JSON.stringify(c.title)}, ${JSON.stringify(c.urls)})`);
    assert.equal(siteLabel(c.urls), c.site, `siteLabel(${JSON.stringify(c.urls)})`);
  }
});
