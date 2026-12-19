// kit/featured.json (docs/connectors-catalog.md "Featured"): an ordered list of registry names and setup ids, the
// service resolves each to its catalog entry. Its rule is in the file's $comment.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

const KIT = path.resolve(import.meta.dirname, '..')

test('featured.json: a list of setup ids and registry names, no duplicates, no setup that is not there', () => {
  const j = JSON.parse(fs.readFileSync(path.join(KIT, 'featured.json'), 'utf8'))
  assert.match(j.$comment, /real MCP usage/)
  assert.match(j.$comment, /reach/)
  assert.ok(Array.isArray(j.featured) && j.featured.length >= 5 && j.featured.length <= 20)
  assert.equal(new Set(j.featured).size, j.featured.length, 'duplicates')
  const setups = fs.readdirSync(path.join(KIT, 'connectors')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5))
  for (const item of j.featured) {
    assert.equal(typeof item, 'string')
    if (item.includes('/')) assert.match(item, /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/, `${item}: a registry name`)
    else assert.ok(setups.includes(item), `${item}: no setup kit/connectors/${item}.json`)
    assert.ok(!item.startsWith('dev.dreamshift/'), `${item}: name a setup by its id`)
  }
})
