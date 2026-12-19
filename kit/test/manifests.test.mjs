// One manifest format for every connector (docs/connectors-catalog.md): the built-ins in kit/connectors are valid,
// team manifests follow their rules, and MCP Registry entries convert to the same format.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AUTH_KINDS, CATEGORIES, categoryOf, EXACT_VERSION, builtinManifests, builtinRuns, catalogEntries, connectorFrom, currentEntry, fromRegistry, teamManifests, validateManifest } from '../lib/manifest.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'td-manifests-'))

test('every built-in manifest is valid, named after its file and has an icon file', () => {
  const dir = path.resolve(import.meta.dirname, '..', 'connectors')
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'))
  assert.ok(files.length >= 50, `only ${files.length} built-in manifests`)
  const icons = path.resolve(import.meta.dirname, '..', '..', 'web', 'public', 'connectors')
  for (const f of files) {
    const m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
    assert.deepEqual(validateManifest(m), [], f)
    assert.equal(`${m.id}.json`, f)
    assert.ok(CATEGORIES.includes(m.category), `${f}: category`)
    assert.ok(AUTH_KINDS.includes(m.auth.kind), `${f}: auth.kind`)
    if (m.icon && !/^https:/.test(m.icon) && fs.existsSync(icons)) assert.ok(fs.existsSync(path.join(icons, m.icon)), `${f}: icon ${m.icon}`)
    if (m.server.package) assert.match(m.server.package.version, EXACT_VERSION, `${f}: exact version`)
  }
})

test('featured ranks are unique and only on built-ins', () => {
  const ranks = builtinManifests().filter(m => m.featured != null).map(m => m.featured)
  assert.ok(ranks.length >= 5)
  assert.equal(new Set(ranks).size, ranks.length)
})

test('built-in manifests come out as tested, and every local one has a run', () => {
  const all = builtinManifests()
  assert.ok(all.every(m => m.source === 'dreamshift' && m.trust === 'tested'))
  const runs = builtinRuns()
  assert.ok(runs.length > 0)
  assert.ok(runs.every(r => Array.isArray(r) && r.every(a => typeof a === 'string')))
  assert.ok(runs.some(r => r.includes('workspace-mcp@2.7.0') || r.join(' ').includes('workspace-mcp')))
})

test('a team manifest may not take a built-in id, be featured or drive this computer', () => {
  const dir = tmp()
  const base = { title: 'Weather', category: 'data', server: { transport: 'http', url: 'https://mcp.weather.example.com/mcp' }, auth: { kind: 'none' } }
  fs.writeFileSync(path.join(dir, 'weather.json'), JSON.stringify({ id: 'weather', ...base }))
  fs.writeFileSync(path.join(dir, 'linear.json'), JSON.stringify({ id: 'linear', ...base }))
  fs.writeFileSync(path.join(dir, 'top.json'), JSON.stringify({ id: 'top', featured: 1, ...base }))
  fs.writeFileSync(path.join(dir, 'mine.json'), JSON.stringify({ id: 'mine', thisMachine: true, ...base }))
  fs.writeFileSync(path.join(dir, 'broken.json'), '{ not json')
  const { manifests, problems } = teamManifests({ dirs: [dir] })
  assert.deepEqual(manifests.map(m => m.id), ['weather'])
  assert.equal(manifests[0].source, 'team')
  assert.equal(manifests[0].trust, 'team')
  assert.equal(problems.length, 4)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('the first team folder wins for an id', () => {
  const a = tmp()
  const b = tmp()
  const m = { id: 'notes', title: 'Notes', category: 'work', server: { transport: 'http', url: 'https://a.example.com/mcp' }, auth: { kind: 'oauth' } }
  fs.writeFileSync(path.join(a, 'notes.json'), JSON.stringify(m))
  fs.writeFileSync(path.join(b, 'notes.json'), JSON.stringify({ ...m, server: { transport: 'http', url: 'https://b.example.com/mcp' } }))
  const { manifests } = teamManifests({ dirs: [a, b] })
  assert.equal(manifests.length, 1)
  assert.equal(manifests[0].server.url, 'https://a.example.com/mcp')
  fs.rmSync(a, { recursive: true, force: true })
  fs.rmSync(b, { recursive: true, force: true })
})

test('fromRegistry: a remote with a URL variable and a secret header', () => {
  const m = fromRegistry({
    name: 'com.example/weather',
    title: 'Weather',
    description: 'Forecasts',
    version: '1.0.0',
    remotes: [
      {
        type: 'streamable-http',
        url: 'https://{tenant}.weather.example.com/mcp',
        variables: { tenant: { description: 'Your workspace', isRequired: true } },
        headers: [{ name: 'Authorization', value: 'Bearer {token}', isSecret: true, description: 'API token' }],
      },
    ],
  })
  assert.equal(m.server.transport, 'http')
  assert.match(m.server.url, /\$\{TENANT\}/)
  assert.equal(m.auth.kind, 'key')
  assert.equal(m.auth.keys.length, 1)
  assert.match(m.server.headers.Authorization, /^Bearer \$\{[A-Z0-9_]+\}$/)
  assert.deepEqual(m.vars.map(v => v.name), ['TENANT'])
  assert.equal(m.vars[0].required, true)
  assert.equal(m.registryName, 'com.example/weather')
  assert.deepEqual(validateManifest(m, { origin: 'registry' }), [])
})

test('fromRegistry: an npm package with a secret env and a positional argument', () => {
  const m = fromRegistry({
    name: 'io.github.someone/notes',
    version: '2.0.0',
    packages: [
      {
        registryType: 'npm',
        identifier: '@someone/notes-mcp',
        version: '2.0.0',
        transport: { type: 'stdio' },
        environmentVariables: [{ name: 'NOTES_TOKEN', isSecret: true, isRequired: true, description: 'Token' }],
        packageArguments: [{ type: 'positional', value: '--readonly' }],
      },
    ],
  })
  assert.equal(m.server.transport, 'stdio')
  assert.deepEqual(m.server.package, { type: 'npm', name: '@someone/notes-mcp', version: '2.0.0' })
  assert.ok(m.server.args.includes('--readonly'))
  assert.equal(m.auth.kind, 'key')
  assert.ok(m.auth.keys.some(k => /NOTES_TOKEN/.test(k.name)))
})

test('fromRegistry: a server Dreamshift cannot run says so', () => {
  const m = fromRegistry({ name: 'io.github.someone/box', version: '1.0.0', packages: [{ registryType: 'oci', identifier: 'docker.io/someone/box', version: '1.0.0', transport: { type: 'stdio' } }] })
  assert.ok(m.unsupported)
  assert.throws(() => connectorFrom(m), /Cannot add/)
})

test('currentEntry keeps only the latest active version', () => {
  const meta = extra => ({ server: { name: 'com.example/x', version: '1.0.0' }, _meta: { 'io.modelcontextprotocol.registry/official': { isLatest: true, status: 'active', ...extra } } })
  assert.equal(currentEntry(meta({})), true)
  assert.equal(currentEntry(meta({ isLatest: false })), false)
  assert.equal(currentEntry(meta({ status: 'deprecated' })), false)
})

test('connectorFrom: vars fill the template, a missing one is reported, a bad one refused', () => {
  const m = { id: 'wx', title: 'Weather', category: 'data', server: { transport: 'http', url: 'https://${TENANT}.weather.example.com/mcp' }, auth: { kind: 'none' }, vars: [{ name: 'TENANT', required: true }] }
  const ok = connectorFrom(m, { vars: { TENANT: 'acme' } })
  assert.equal(ok.c.url, 'https://acme.weather.example.com/mcp')
  assert.deepEqual(ok.missingVars, [])
  assert.deepEqual(connectorFrom(m).missingVars, ['TENANT'])
  assert.throws(() => connectorFrom(m, { vars: { TENANT: '${OTHER_KEY}' } }), /no "\$\{"/)
  assert.throws(() => connectorFrom(m, { vars: { REGION: 'eu' } }), /takes TENANT/)
  assert.doesNotThrow(() => connectorFrom(m, { vars: { TENANT: 'acme', REGION: 'eu' }, lenient: true }))
})

test('catalogEntries: built-ins with the names they are connected as', () => {
  const entries = catalogEntries([], { linear: { recipe: 'linear', type: 'http', url: 'https://mcp.linear.app/mcp' }, 'linear-work': { recipe: 'linear', type: 'http' } })
  const linear = entries.find(e => e.id === 'linear')
  assert.deepEqual(linear.connected.sort(), ['linear', 'linear-work'])
  assert.ok(entries.every(e => !('file' in e)))
  assert.deepEqual(entries.find(e => e.id === 'slack').connected, [])
})

test('fromRegistry: a readable title and a category for entries that name neither', () => {
  const notion = fromRegistry({ name: 'com.notion/mcp', description: "Notion's official MCP server: search, read, and update your Notion workspace", version: '1.0.0', remotes: [{ type: 'streamable-http', url: 'https://mcp.notion.com/mcp' }] })
  assert.equal(notion.title, 'Notion')
  assert.equal(notion.category, 'work')
  assert.equal(fromRegistry({ name: 'io.github.someone/figma-mcp-server', version: '1.0.0', remotes: [{ type: 'streamable-http', url: 'https://figma.example.com/mcp' }] }).title, 'Figma')
  assert.equal(categoryOf('Stripe payments and invoices'), 'money')
  assert.equal(categoryOf('Query your Postgres database'), 'data')
  assert.equal(categoryOf('Deploy to Vercel'), 'cloud')
  assert.equal(categoryOf('Something unrelated'), 'other')
  for (const c of ['money', 'data', 'cloud', 'work', 'other']) assert.ok(CATEGORIES.includes(c))
})
