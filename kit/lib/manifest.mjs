// Connector manifests (docs/connectors-catalog.md, schema kit/connector.schema.json): one format for every connector,
// wherever it comes from.
//   built-in   kit/connectors/*.json, tested by us (source "dreamshift")
//   team       ~/.config/taskdesk/connectors.d (the person's own), $TASKDESK_TEAM_CONNECTORS_DIR (the server's, set by
//              Dreamshift to <data>/connectors.d) and each set-up profile's connectors/ folder (source "team")
//   registry   an official MCP Registry server.json, converted by fromRegistry (source "registry")
// connectorFrom turns a manifest into what connectors.json keeps (lib/connectors.mjs).
import fs from 'node:fs'
import path from 'node:path'
import { CONFIG_DIR, KIT, readJson, slug } from './util.mjs'
import { profileDir } from './profiles.mjs'

export const CATEGORIES = ['work', 'tasks', 'code', 'cloud', 'sales', 'money', 'data', 'design', 'web', 'auto', 'other']
export const AUTH_KINDS = ['none', 'oauth', 'oauth-app', 'cimd', 'key', 'account']
export const PROVIDERS = ['google', 'microsoft', 'github']
export const BUILTIN_DIR = path.join(KIT, 'connectors')
/** An exact package version: 1.2.3, with an optional pre-release or build suffix; never a range or "latest". */
export const EXACT_VERSION = /^\d+\.\d+\.\d+([-+.][0-9A-Za-z.+-]*)?$/
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/
const UPPER = /^[A-Z][A-Z0-9_]*$/
const FIELDS = ['$schema', 'id', 'title', 'about', 'publisher', 'icon', 'color', 'category', 'featured', 'registryName', 'server', 'auth', 'vars', 'accounts', 'account', 'thisMachine', 'requires', 'note', 'unsupported']
/** Added when a manifest is loaded, never written in one. */
const ANNOTATIONS = ['source', 'trust', 'vendor', 'file', 'connected']
const SERVER_FIELDS = ['transport', 'url', 'headers', 'package', 'command', 'runtimeArgs', 'args', 'env', 'launchArgs']
/** ${NAME}s that are no key: filled in by the kit itself (lib/util.mjs fill). */
const BUILTIN_PLACEHOLDERS = ['HOME', 'TASKDESK_KIT_HOME']

const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x)
const strings = x => Array.isArray(x) && x.every(s => typeof s === 'string')
const stringMap = x => isObj(x) && Object.values(x).every(s => typeof s === 'string')
const placeholdersIn = s => [...String(s).matchAll(/\$\{([A-Za-z0-9_]+)\}/g)].map(m => m[1])
const httpUrl = u => {
  try {
    const x = new URL(u.replace(/\$\{[A-Za-z0-9_]+\}/g, 'x'))
    return x.protocol === 'https:' || x.protocol === 'http:'
  } catch {
    return false
  }
}

/** Every text of a server that may hold ${NAME}. */
function serverTexts(s) {
  return [s.url, ...Object.values(s.headers ?? {}), ...Object.values(s.env ?? {}), ...(s.args ?? []), ...(s.runtimeArgs ?? [])].filter(x => typeof x === 'string')
}

/**
 * What is wrong with a manifest, as one line each (an empty list: valid). origin: 'builtin' (kit/connectors), 'team'
 * (connectors.d, a profile, `taskdesk add <file>`) or 'registry' (fromRegistry). builtinIds: the ids a team manifest
 * may not take.
 */
export function validateManifest(m, { origin = 'builtin', builtinIds = [] } = {}) {
  const errors = []
  const no = msg => errors.push(msg)
  if (!isObj(m)) return ['not a JSON object']
  for (const k of Object.keys(m)) if (!FIELDS.includes(k) && !ANNOTATIONS.includes(k)) no(`unknown field "${k}"`)
  if (typeof m.id !== 'string' || !ID.test(m.id)) no('id: lower-case letters, digits and dashes')
  if (typeof m.title !== 'string' || !m.title.trim()) no('title: missing')
  if (m.about !== undefined && typeof m.about !== 'string') no('about: text')
  if (m.publisher !== undefined && (!isObj(m.publisher) || typeof m.publisher.name !== 'string' || (m.publisher.domain !== undefined && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(m.publisher.domain)))) no('publisher: { name, domain }')
  if (m.icon !== undefined) {
    const file = typeof m.icon === 'string' && /^[a-z0-9][a-z0-9._-]*\.(svg|png)$/.test(m.icon)
    const url = typeof m.icon === 'string' && /^https:\/\/\S+$/.test(m.icon)
    if (origin === 'builtin' ? !file : !url) no(origin === 'builtin' ? 'icon: a file in web/public/connectors/' : 'icon: an https address')
  }
  if (m.color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(m.color)) no('color: #rrggbb')
  if (m.category !== undefined && !CATEGORIES.includes(m.category)) no(`category: one of ${CATEGORIES.join(', ')}`)
  if (m.featured !== undefined && (origin !== 'builtin' || !Number.isInteger(m.featured) || m.featured < 1)) no('featured: only built-in manifests, a rank from 1')
  if (m.thisMachine !== undefined && (typeof m.thisMachine !== 'boolean' || (m.thisMachine && origin !== 'builtin'))) no('thisMachine: only built-in manifests')
  if (m.registryName !== undefined && (typeof m.registryName !== 'string' || !/^[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+$/.test(m.registryName))) no('registryName: namespace/name')
  if (m.accounts !== undefined && typeof m.accounts !== 'boolean') no('accounts: true or false')
  if (m.requires !== undefined && !strings(m.requires)) no('requires: a list of commands')
  if (m.note !== undefined && typeof m.note !== 'string') no('note: text')
  if (m.unsupported !== undefined && (origin !== 'registry' || typeof m.unsupported !== 'string')) no('unsupported: only for registry entries')
  if (origin === 'team' && builtinIds.includes(m.id)) no(`id: "${m.id}" is a built-in connector`)

  const s = m.server
  if (!isObj(s)) no('server: missing')
  else {
    for (const k of Object.keys(s)) if (!SERVER_FIELDS.includes(k)) no(`server: unknown field "${k}"`)
    if (!['http', 'sse', 'stdio'].includes(s.transport)) no('server.transport: http, sse or stdio')
    const ways = ['url', 'package', 'command'].filter(k => s[k] !== undefined)
    if (ways.length > 1 || (!ways.length && !m.unsupported)) no('server: exactly one of url, package and command')
    if (s.url !== undefined && (typeof s.url !== 'string' || !httpUrl(s.url) || s.transport === 'stdio')) no('server.url: an http(s) address, transport http or sse')
    if (s.headers !== undefined && (!stringMap(s.headers) || s.transport === 'stdio')) no('server.headers: names to texts, for http or sse')
    if (s.package !== undefined) {
      const p = s.package
      if (!isObj(p) || typeof p.name !== 'string' || !p.name || typeof p.type !== 'string') no('server.package: { type, name, version }')
      else {
        if (!['npm', 'pypi'].includes(p.type) && !m.unsupported) no('server.package.type: npm or pypi')
        if (typeof p.version !== 'string' || (!m.unsupported && !EXACT_VERSION.test(p.version))) no(`server.package.version: an exact version (${p.name}@1.2.3)`)
      }
      if (s.transport !== 'stdio') no('server.package: transport stdio')
    }
    if (s.command !== undefined) {
      if (typeof s.command !== 'string' || !/^[A-Za-z0-9._-]+$/.test(s.command)) no('server.command: a program name')
      if (origin !== 'builtin' || !m.thisMachine) no('server.command: only built-in manifests that drive this computer (thisMachine)')
      if (s.transport !== 'stdio') no('server.command: transport stdio')
    }
    for (const k of ['args', 'runtimeArgs']) if (s[k] !== undefined && !strings(s[k])) no(`server.${k}: a list of texts`)
    if (s.env !== undefined && !stringMap(s.env)) no('server.env: names to texts')
    if (s.launchArgs !== undefined && (origin !== 'builtin' || !isObj(s.launchArgs) || !Object.values(s.launchArgs).every(strings))) no('server.launchArgs: only built-in manifests')
  }

  const a = m.auth
  if (!isObj(a) || !AUTH_KINDS.includes(a.kind)) no(`auth.kind: one of ${AUTH_KINDS.join(', ')}`)
  else {
    for (const k of Object.keys(a)) if (!['kind', 'keys', 'provider'].includes(k)) no(`auth: unknown field "${k}"`)
    if (a.keys !== undefined && (!Array.isArray(a.keys) || !a.keys.every(k => isObj(k) && UPPER.test(k.name ?? '') && Object.keys(k).every(f => ['name', 'label', 'help', 'url', 'shared'].includes(f)) && (k.url === undefined || /^https:\/\//.test(k.url))))) no('auth.keys: [{ name: UPPER_CASE, label, help, url (https), shared }]')
    if (a.kind === 'key' && !a.keys?.length) no('auth.keys: a key connector names its keys')
    if (a.provider !== undefined && (!PROVIDERS.includes(a.provider) || a.kind !== 'account')) no(`auth.provider: ${PROVIDERS.join(', ')}, with kind account`)
    if (a.kind === 'account' && !a.provider) no('auth.provider: an account connector names its provider')
    if (a.provider && origin !== 'builtin') no('auth.provider: only built-in manifests')
  }
  if (m.vars !== undefined) {
    if (!Array.isArray(m.vars) || !m.vars.every(v => isObj(v) && UPPER.test(v.name ?? '') && Object.keys(v).every(f => ['name', 'label', 'help', 'required', 'default', 'choices'].includes(f)) && (v.default == null || typeof v.default === 'string') && (v.choices === undefined || strings(v.choices)))) no('vars: [{ name: UPPER_CASE, label, help, required, default, choices }]')
  }
  if (m.account !== undefined && (!isObj(m.account) || !UPPER.test(m.account.env ?? '') || a?.kind !== 'account')) no('account: { env: NAME }, for account connectors')

  // Every ${NAME} is a key, a var or one the kit fills in itself.
  if (isObj(s) && isObj(a)) {
    const keys = (a.keys ?? []).map(k => k.name)
    const vars = Array.isArray(m.vars) ? m.vars.map(v => v.name) : []
    for (const n of new Set(serverTexts(s).flatMap(placeholdersIn))) if (!keys.includes(n) && !vars.includes(n) && !BUILTIN_PLACEHOLDERS.includes(n)) no(`server: \${${n}} is neither a key (auth.keys) nor a var`)
    const both = keys.filter(k => vars.includes(k))
    if (both.length) no(`${both.join(', ')}: a key and a var at once`)
  }
  return errors
}

// ---------- Loading ----------

const cache = new Map()
function readDir(dir) {
  let files = []
  try {
    files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()
  } catch {
    return []
  }
  return files.map(f => {
    const file = path.join(dir, f)
    try {
      return { file, m: JSON.parse(fs.readFileSync(file, 'utf8')) }
    } catch (e) {
      return { file, error: `not JSON (${e.message})` }
    }
  })
}

/** The built-in manifests (kit/connectors/*.json), each with source "dreamshift" and trust "tested". Read once. */
export function builtinManifests({ dir = BUILTIN_DIR } = {}) {
  if (cache.has(dir)) return cache.get(dir)
  const out = []
  for (const { file, m, error } of readDir(dir)) {
    const errors = error ? [error] : validateManifest(m, { origin: 'builtin' })
    // A broken built-in is a bug of ours (kit/test/manifests.test.mjs fails on it): left out, never a crash.
    if (errors.length) console.error(`taskdesk: ${path.basename(file)}: ${errors.join('; ')}`)
    else out.push({ ...m, source: 'dreamshift', trust: 'tested' })
  }
  cache.set(dir, out)
  return out
}

/** The folders team manifests come from, in this order (the first manifest of an id wins). */
export function teamDirs({ env = process.env, configDir = CONFIG_DIR, profiles } = {}) {
  profiles ??= readJson(path.join(configDir, 'config.json'), {})?.profiles
  const dirs = [path.join(configDir, 'connectors.d')]
  const server = env.TASKDESK_TEAM_CONNECTORS_DIR
  if (server && path.isAbsolute(server)) dirs.push(server)
  for (const p of Array.isArray(profiles) ? profiles : []) {
    const d = profileDir(p)
    if (d) dirs.push(path.join(d, 'connectors'))
  }
  return [...new Set(dirs)]
}

/** Team manifests ({ manifests, problems }): valid ones with source and trust "team"; problems names each file left out. */
export function teamManifests(opts = {}) {
  const builtinIds = builtinManifests(opts.builtinDir ? { dir: opts.builtinDir } : {}).map(m => m.id)
  const manifests = []
  const problems = []
  const seen = new Set()
  for (const dir of opts.dirs ?? teamDirs(opts)) {
    for (const { file, m, error } of readDir(dir)) {
      const errors = error ? [error] : validateManifest(m, { origin: 'team', builtinIds })
      if (errors.length) {
        problems.push({ file, errors })
        continue
      }
      if (seen.has(m.id)) continue
      seen.add(m.id)
      manifests.push({ ...m, source: 'team', trust: 'team', file })
    }
  }
  return { manifests, problems }
}

/** Built-in, then team manifests. */
export function allManifests(opts = {}) {
  return [...builtinManifests(opts.builtinDir ? { dir: opts.builtinDir } : {}), ...teamManifests(opts).manifests]
}

/** The manifest a saved connector was made from (built-in by `recipe`, team by `manifest`), or null. */
export function manifestOf(c, opts) {
  if (!c) return null
  if (c.recipe) return builtinManifests(opts).find(m => m.id === c.recipe) ?? null
  if (c.source === 'team' && c.manifest) return teamManifests(opts).manifests.find(m => m.id === c.manifest) ?? null
  return null
}

/**
 * `taskdesk catalog --json`: every built-in and team manifest with its source, trust and the connectors made from it
 * (`connected`: names in connectors.json whose recipe, team manifest, registry name or address is this one).
 */
export function catalogEntries(_names, connectors = {}, opts = {}) {
  const bare = u => (u ?? '').replace(/\/+$/, '')
  return allManifests(opts).map(m => {
    const connected = Object.entries(connectors)
      .filter(([, c]) => (m.source === 'dreamshift' && c.recipe === m.id) || (m.source === 'team' && c.source === 'team' && c.manifest === m.id) || (!!m.registryName && c.registryName === m.registryName) || (!!m.server.url && !!c.url && bare(c.url) === bare(m.server.url)))
      .map(([n]) => n)
    const { file: _file, ...rest } = m
    return { ...rest, connected }
  })
}

/** `taskdesk add <x>`: a manifest file (a path to an existing .json) or an https address of one (ends in .json). */
export function isManifestRef(input) {
  if (typeof input !== 'string' || !/\.json$/i.test(input.split(/[?#]/)[0])) return false
  if (/^https:\/\//.test(input)) return true
  return !/^[a-z]+:\/\//i.test(input) && fs.existsSync(path.resolve(input))
}

/**
 * One manifest from a file or an https address, checked by the team rules; null when an address does not answer a
 * manifest (then it is an MCP server's address after all). Source "team" for a file, "url" for an address.
 */
export async function loadManifestRef(input, { f = fetch } = {}) {
  let m
  const remote = /^https:\/\//.test(input)
  if (remote) {
    try {
      const res = await f(input, { signal: AbortSignal.timeout(15000), headers: { accept: 'application/json' }, redirect: 'error' })
      if (!res.ok) return null
      const text = await res.text()
      if (text.length > 256 * 1024) return null
      m = JSON.parse(text)
    } catch {
      return null
    }
    if (!isObj(m) || !('server' in m) || !('id' in m)) return null
  } else {
    try {
      m = JSON.parse(fs.readFileSync(path.resolve(input), 'utf8'))
    } catch (e) {
      throw new Error(`${input}: not a JSON manifest (${e.message})`)
    }
  }
  const errors = validateManifest(m, { origin: 'team', builtinIds: builtinManifests().map(b => b.id) })
  if (errors.length) throw new Error(`${input}: ${errors.join('; ')}`)
  return remote ? { ...m, source: 'url', trust: 'url' } : { ...m, source: 'team', trust: 'team', file: path.resolve(input) }
}

/** What `server/computerimport.ts` checks a local connector against: each built-in's command and arguments. */
export function builtinRuns(opts) {
  return builtinManifests(opts)
    .map(m => (m.server.package || m.server.command ? (({ command, args }) => [command, ...args])(runOf(m.server)) : null))
    .filter(Boolean)
}

// ---------- A manifest → a connector ----------

/** How a stdio server starts: npx/uvx with the pinned package, or the built-in's own command. */
function runOf(s) {
  if (s.command) return { command: s.command, args: [...(s.args ?? [])] }
  const p = s.package
  const spec = `${p.name}@${p.version}`
  const named = a => a === p.name || a.startsWith(`${p.name}@`) || a.startsWith(`${p.name}==`)
  // Runtime arguments that name the package itself (npx -p pkg bin) get the pinned version instead of "latest".
  const rt = (s.runtimeArgs ?? []).filter(a => !(p.type === 'npm' && (a === '-y' || a === '--yes'))).map(a => (named(a) ? spec : a))
  const pkg = rt.includes(spec) ? [] : [spec]
  return p.type === 'npm' ? { command: 'npx', args: ['-y', ...rt, ...pkg, ...(s.args ?? [])] } : { command: 'uvx', args: [...rt, ...pkg, ...(s.args ?? [])] }
}

/** A manifest's server in the shape connectors.json keeps (type, url and headers, or command, args, env, launchArgs). */
export function savedServer(s) {
  if (s.url) return { type: s.transport, url: s.url, ...(s.headers ? { headers: { ...s.headers } } : {}) }
  const run = runOf(s)
  return { type: 'stdio', command: run.command, args: run.args, ...(s.env ? { env: { ...s.env } } : {}), ...(s.launchArgs ? { launchArgs: structuredClone(s.launchArgs) } : {}) }
}

export const UNSUPPORTED_TEXT = {
  oci: 'it runs as a container image (oci), which Dreamshift does not start',
  mcpb: 'it comes as an MCP bundle (mcpb), which Dreamshift does not start',
  cargo: 'it comes as a Rust crate (cargo), which Dreamshift does not start',
  nuget: 'it comes as a .NET package (nuget), which Dreamshift does not start',
  'local-http': 'its package runs a local web server instead of stdio, which Dreamshift does not start',
  'key-in-url': 'it takes its key in the address, which Dreamshift does not store there',
  'loose-version': 'its package names no exact version, and Dreamshift only runs exact versions',
  none: 'it names neither a server address nor a package',
}
export const unsupportedText = m => `${m.title ?? m.id}: ${UNSUPPORTED_TEXT[m.unsupported] ?? `not supported (${m.unsupported})`}.`

const suffixOf = label => (label ? `_${label.toUpperCase().replace(/-/g, '_')}` : '')

/**
 * The connector (as connectors.json keeps it) a manifest makes, without saving or asking anything:
 * { c, help: { KEY: help }, keys: [key names, account-suffixed], vars: [names], missingVars: [names] }.
 * label: the --account part (its own keys get _LABEL, shared keys stay); email: --email (an account manifest puts it into
 * `account.env`); vars: { NAME: value } (--var).
 */
export function connectorFrom(m, { label = null, email, vars = {}, lenient = false } = {}) {
  if (m.unsupported) throw new Error(`Cannot add ${unsupportedText(m)}`)
  const defs = m.vars ?? []
  // lenient: a saved connector brought up to date (refreshFromRecipes) keeps going when its manifest dropped a var.
  if (lenient) vars = Object.fromEntries(Object.entries(vars).filter(([n]) => defs.some(v => v.name === n)))
  for (const n of Object.keys(vars)) if (!defs.some(v => v.name === n)) throw new Error(`--var ${n}: ${m.id} takes ${defs.length ? defs.map(v => v.name).join(', ') : 'no vars'}`)
  const values = {}
  const missingVars = []
  for (const v of defs) {
    const given = vars[v.name]
    if (given != null && given !== '') {
      const s = String(given)
      // A value never becomes a key lookup (${OTHER_KEY} sent to this server) or a second line.
      if (/\$\{|[\r\n\0]/.test(s)) throw new Error(`--var ${v.name}: no "\${" and no line breaks`)
      if (v.choices?.length && !v.choices.includes(s)) throw new Error(`--var ${v.name}: one of ${v.choices.join(', ')}`)
      values[v.name] = s
    } else if (v.default != null) values[v.name] = v.default
    else if (v.required === false) values[v.name] = ''
    else missingVars.push(v.name)
  }
  const sfx = suffixOf(label)
  const own = new Set((m.auth.keys ?? []).filter(k => !k.shared).map(k => k.name))
  const sub = t => (typeof t === 'string' ? t.replace(/\$\{([A-Za-z0-9_]+)\}/g, (all, n) => (n in values ? values[n] : own.has(n) && sfx ? `\${${n}${sfx}}` : all)) : t)
  const subMap = o => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k, sub(v)]))
  const s = m.server
  const origin =
    m.source === 'dreamshift' ? { source: 'recipe', recipe: m.id } : m.source === 'team' ? { source: 'team', manifest: m.id, title: m.title } : m.source === 'url' ? { source: 'url', title: m.title } : { source: 'registry', registryName: m.registryName, trust: m.trust, title: m.title }
  if (m.registryName && !origin.registryName) origin.registryName = m.registryName
  let c
  if (s.url) {
    c = { ...origin, type: s.transport, url: sub(s.url) }
    if (s.headers && Object.keys(s.headers).length) c.headers = subMap(s.headers)
  } else {
    const run = runOf(s)
    c = { ...origin, type: 'stdio', command: run.command, args: run.args.map(sub) }
    if (s.env && Object.keys(s.env).length) c.env = subMap(s.env)
    if (s.launchArgs) c.launchArgs = structuredClone(s.launchArgs)
    const requires = m.requires ?? (s.package ? [run.command] : [])
    if (requires.length) c.requires = [...requires]
  }
  if (m.account) {
    // One sign-in per instance: the address pins it (Google: USER_GOOGLE_EMAIL, Microsoft: MS365_MCP_EXPECTED_USERNAME).
    if (label && !email) throw new Error(`${m.id} --account ${label} also needs --email <the address to log in with>`)
    if (email) c.env = { ...c.env, [m.account.env]: email }
  }
  if (m.thisMachine) c.thisMachine = true
  const help = {}
  for (const k of m.auth.keys ?? []) {
    const n = own.has(k.name) ? `${k.name}${sfx}` : k.name
    help[n] = [k.label, k.help].filter(Boolean).join(': ') + (k.url ? ` (${k.url})` : '')
  }
  const texts = [c.url, ...(c.args ?? []), ...Object.values(c.env ?? {}), ...Object.values(c.headers ?? {})].filter(Boolean)
  const keys = [...new Set(texts.flatMap(placeholdersIn))].filter(n => !BUILTIN_PLACEHOLDERS.includes(n) && !defs.some(v => v.name === n))
  if (Object.keys(values).length) c.vars = values
  return { c, help, keys, vars: defs.map(v => v.name), missingVars }
}

// ---------- The official MCP Registry ----------

// Publishers that run other people's services through their own servers (and their own key).
const PROXIES = ['ai.smithery', 'ai.waystation', 'io.github.pipeworx-io', 'com.pulsemcp']
// Namespaces where anyone gets a subdomain: app.lovable.<site> is a Lovable user, not Lovable.
const HOSTING = ['app.vercel', 'app.lovable', 'dev.workers', 'app.netlify', 'app.onrender', 'com.herokuapp', 'dev.pages', 'app.fly', 'app.replit']
const GENERIC = ['mcp', 'mcp-server', 'server', 'remote-mcp']

/**
 * Who publishes a registry entry, from its name (namespace/server) and where it runs. The registry
 * only lets you publish com.notion/… if you control notion.com, and io.github.notion/… if you are
 * the GitHub org "notion".
 *   vendor     the service publishes it itself: named after the namespace, running on its domain
 *   proxy      a third party relaying other services through its own servers (and its own key)
 *   community  everything else
 * `vendor` is the publisher's name (notion, linear …), to check it against what you searched for.
 */
export function trustOf(name, title = '', url) {
  const [ns, part = ''] = name.split('/')
  const labels = ns.toLowerCase().split('.')
  if (PROXIES.some(p => ns === p || ns.startsWith(`${p}.`))) return { trust: 'proxy', vendor: null }
  if (labels.length < 2 || HOSTING.some(h => ns.startsWith(`${h}.`))) return { trust: 'community', vendor: null }
  const github = ns.startsWith('io.github.')
  const label = github ? labels[2] : labels[1]
  const words = slug(`${part} ${title}`).split('-')
  const named = GENERIC.includes(part.toLowerCase()) || words.includes(label) || slug(part) === label
  const domain = github ? null : [...labels].reverse().join('.')
  let host = ''
  try {
    host = url ? new URL(url).hostname : ''
  } catch {}
  const onDomain = !url || (github ? host.includes(label) : host === domain || host.endsWith(`.${domain}`))
  return named && onDomain && label ? { trust: 'vendor', vendor: label } : { trust: 'community', vendor: null }
}

/**
 * The connector name for a registry entry: its title without "mcp"/"server" words (figma-mcp-server → figma), or,
 * when nothing is left (Cloudflare, Notion, Stripe … all have the title "mcp"), the publisher from the namespace
 * (com.cloudflare.mcp/mcp → cloudflare, io.github.zoom/… → zoom). Never the bare "mcp": a second such service would
 * overwrite the first.
 */
export function registryId(registryName, title = '') {
  const words = slug(title).split('-').filter(w => w && !['mcp', 'server', 'remote'].includes(w))
  if (words.length) return words.join('-').slice(0, 80).replace(/-+$/, '')
  const labels = (registryName.split('/')[0] ?? '').toLowerCase().split('.')
  const owner = registryName.startsWith('io.github.') ? labels[2] : labels[1]
  return slug(owner || registryName.split('/').pop() || registryName).slice(0, 80).replace(/-+$/, '') || 'connector'
}

/**
 * A readable title for a registry entry without one: its name part without "mcp"/"server" words, in title case
 * (com.example/figma-mcp-server → "Figma"); when nothing is left (com.notion/mcp), the publisher (→ "Notion").
 */
function titleOf(registryName) {
  const part = registryName.split('/')[1] ?? ''
  const words = slug(part).split('-').filter(w => w && !['mcp', 'server', 'remote'].includes(w))
  const base = words.length ? words : [registryId(registryName)]
  return base.join(' ').replace(/\b[a-z]/g, c => c.toUpperCase())
}

/**
 * A registry entry's category from words in its title, name and description; the first that fits wins, else
 * "other". Only a guess for the catalog's filter: a built-in or team manifest names its own.
 */
const CATEGORY_WORDS = [
  ['money', /\b(payments?|invoices?|invoicing|accounting|bank(ing)?|stripe|paypal|finance|financial|expenses?|billing|crypto|wallet|ledger)\b/],
  ['sales', /\b(crm|sales|leads?|hubspot|salesforce|pipedrive|marketing|email campaigns?|newsletter|ads|advertising|seo)\b/],
  ['code', /\b(github|gitlab|bitbucket|git|code|coding|repository|repositories|pull requests?|ci|cd|devops|sentry|debug(ging)?|ide|npm|pypi|compiler|lint)\b/],
  ['cloud', /\b(aws|azure|gcp|google cloud|cloudflare|vercel|netlify|kubernetes|k8s|docker|terraform|serverless|hosting|deploy(ments?)?|infrastructure|dns)\b/],
  ['data', /\b(database|sql|postgres(ql)?|mysql|mongodb|redis|supabase|bigquery|snowflake|analytics|data warehouse|spreadsheets?|csv|metrics|vector)\b/],
  ['tasks', /\b(tasks?|todos?|issues?|tickets?|projects?|jira|linear|asana|trello|clickup|kanban|sprints?)\b/],
  ['design', /\b(design|figma|canva|images?|photos?|video|graphics|ui|ux|diagrams?|illustrations?)\b/],
  ['web', /\b(browser|web search|search engine|scrap(e|ing|er)|crawl(er|ing)?|websites?|urls?|news|weather|maps?)\b/],
  ['auto', /\b(automation|workflows?|zapier|n8n|make\.com|ifttt|integrations?|webhooks?)\b/],
  ['work', /\b(email|mail|calendar|meetings?|notes?|docs?|documents?|notion|slack|teams|chat|messages?|drive|files?|wiki|knowledge)\b/],
]
export function categoryOf(text) {
  const t = String(text).toLowerCase().replace(/[-_/.]+/g, ' ')
  return CATEGORY_WORDS.find(([, re]) => re.test(t))?.[0] ?? 'other'
}

/** UPPER_CASE for a key or var name: "api-host" → API_HOST. */
const up = s => {
  const x = String(s).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return /^[A-Z]/.test(x) ? x : `V_${x}`
}

/**
 * A registry server.json (the `server` of an answer of registry.modelcontextprotocol.io/v0.1/servers, or the whole
 * item `{ server, _meta }`) as a manifest with source "registry", its trust (trustOf) and publisher. A remote
 * (streamable-http first, then sse) wins over a package; npm and pypi packages run with npx/uvx at the published
 * version. Template variables (`{name}` in a remote's URL or headers, in package and runtime arguments, environment
 * variables) become `vars` (a value the person gives, not a secret) or `auth.keys` (isSecret), instead of being
 * dropped. An entry Dreamshift cannot start (only oci, mcpb, cargo or nuget packages, …) is still a manifest, marked
 * `unsupported` with the reason, so a catalog can show it and `add` refuses it with that reason.
 */
export function fromRegistry(serverJson, meta) {
  // meta (the item's _meta) is taken for the caller's convenience: what to index is its choice (currentEntry).
  const server = serverJson?.server && !serverJson.name ? serverJson.server : serverJson
  if (!isObj(server) || typeof server.name !== 'string') throw new Error('fromRegistry: not a server.json')
  const name = server.name
  const title = server.title || titleOf(name)
  const id = registryId(name, server.title ?? '')
  const keys = new Map()
  const vars = new Map()
  const key = (n, info = {}) => {
    if (!keys.has(n)) keys.set(n, { name: n, ...(info.description ? { help: info.description } : {}) })
    return `\${${n}}`
  }
  const variable = (n, info = {}) => {
    if (!vars.has(n)) {
      const v = { name: n }
      if (info.description) v.help = info.description
      if (info.default != null) v.default = String(info.default)
      // A template variable must be filled unless it has a default or says it is optional.
      v.required = info.isRequired === true || (info.isRequired === undefined && info.default == null)
      if (Array.isArray(info.choices) && info.choices.length) v.choices = info.choices.map(String)
      vars.set(n, v)
    }
    return `\${${n}}`
  }
  /**
   * `{x}` in a value → ${KEY} or ${VAR}. defs: the input's own `variables`, then the remote's. secret: the whole
   * input is secret. Returns null when an optional part has no value (the argument is then left out).
   */
  const template = (value, defs, { secret = false, optional = false } = {}) => {
    let open = false
    const out = String(value).replace(/\{([A-Za-z0-9_.-]+)\}/g, (_, x) => {
      const d = defs?.[x] ?? {}
      if (optional && d.default == null && d.isRequired !== true) open = true
      return secret || d.isSecret ? key(`${up(id)}_${up(x)}`, d) : variable(up(x), d)
    })
    return open ? null : out
  }
  const remotes = Array.isArray(server.remotes) ? server.remotes : []
  const remote = remotes.find(r => r.type === 'streamable-http') ?? remotes.find(r => r.type === 'sse')
  const packages = Array.isArray(server.packages) ? server.packages : []
  const pkg = packages.find(p => ['npm', 'pypi'].includes(p.registryType) && (p.transport?.type ?? 'stdio') === 'stdio')
  let unsupported
  const s = {}
  if (remote && typeof remote.url === 'string') {
    s.transport = remote.type === 'sse' ? 'sse' : 'http'
    const urlDefs = remote.variables ?? {}
    if (/\{[^}]+\}/.test(remote.url) && Object.entries(urlDefs).some(([x, d]) => d?.isSecret && remote.url.includes(`{${x}}`))) unsupported = 'key-in-url'
    s.url = template(remote.url, urlDefs)
    const headers = {}
    for (const h of Array.isArray(remote.headers) ? remote.headers : []) {
      if (!h?.name) continue
      const defs = { ...urlDefs, ...(h.variables ?? {}) }
      if (h.value != null && /\{[^}]+\}/.test(h.value)) {
        const v = template(h.value, defs, { secret: !!h.isSecret, optional: !h.isRequired && !h.isSecret })
        if (v != null) headers[h.name] = v
      } else if (h.value != null && !h.isSecret) headers[h.name] = String(h.value)
      // "Authorization" without a template is a bearer token: store just the token.
      else if (/^authorization$/i.test(h.name)) headers[h.name] = `Bearer ${key(`${up(id)}_TOKEN`, h)}`
      else if (h.isSecret) headers[h.name] = key(`${up(id)}_${up(h.name)}`, h)
      else if (h.isRequired || h.default != null) headers[h.name] = variable(up(h.name), h)
    }
    if (Object.keys(headers).length) s.headers = headers
  } else if (pkg) {
    s.transport = 'stdio'
    s.package = { type: pkg.registryType, name: String(pkg.identifier ?? ''), version: String(pkg.version ?? '') }
    // Supply chain: only an exact version runs (never "latest" or a range).
    if (!EXACT_VERSION.test(s.package.version)) unsupported = 'loose-version'
    const args = list => {
      const out = []
      for (const a of Array.isArray(list) ? list : []) {
        if (!isObj(a)) continue
        // The argument's own value, else its valueHint (positional) or flag name (named) as a variable to fill.
        const hint = a.type === 'named' ? String(a.name ?? '').replace(/^-+/, '') : a.valueHint
        const value = a.value != null ? String(a.value) : hint ? `{${hint}}` : null
        const defs = { ...(a.variables ?? {}), ...(a.value == null && hint ? { [hint]: a } : {}) }
        const v = value == null ? null : template(value, defs, { secret: !!a.isSecret, optional: a.isRequired !== true })
        if (v == null && a.type === 'named' && a.value == null && a.isRequired !== true) continue
        if (v == null) continue
        if (a.type === 'named') out.push(String(a.name), v)
        else out.push(v)
      }
      return out
    }
    const rt = args(pkg.runtimeArguments)
    const pa = args(pkg.packageArguments)
    if (rt.length) s.runtimeArgs = rt
    if (pa.length) s.args = pa
    const env = {}
    for (const e of Array.isArray(pkg.environmentVariables) ? pkg.environmentVariables : []) {
      if (!e?.name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(e.name)) continue
      const own = UPPER.test(e.name) ? e.name : up(e.name)
      if (e.value != null && /\{[^}]+\}/.test(e.value)) {
        const v = template(e.value, e.variables, { secret: !!e.isSecret, optional: !e.isRequired && !e.isSecret })
        if (v != null) env[e.name] = v
      } else if (e.value != null && !e.isSecret) env[e.name] = String(e.value)
      else if (e.isSecret) env[e.name] = key(own, e)
      else if (e.isRequired || e.default != null) env[e.name] = variable(own, e)
    }
    if (Object.keys(env).length) s.env = env
  } else {
    // Nothing Dreamshift can start: say what it is.
    const other = packages.find(p => p?.registryType)
    unsupported = other ? ((other.transport?.type ?? 'stdio') !== 'stdio' && ['npm', 'pypi'].includes(other.registryType) ? 'local-http' : String(other.registryType)) : 'none'
    s.transport = 'stdio'
    if (other) s.package = { type: String(other.registryType), name: String(other.identifier ?? ''), version: String(other.version ?? '') }
  }
  const t = trustOf(name, server.title ?? '', s.url)
  const ns = name.split('/')[0].toLowerCase()
  const labels = ns.split('.')
  const github = ns.startsWith('io.github.')
  const publisher = { name: (github ? labels[2] : labels[1]) || ns }
  if (!github && labels.length >= 2) publisher.domain = [...labels].reverse().join('.')
  const icon = (Array.isArray(server.icons) ? server.icons : []).find(i => typeof i?.src === 'string' && /^https:\/\/\S+$/.test(i.src) && (/^image\/(svg\+xml|png)$/.test(i.mimeType ?? '') || /\.(svg|png)(\?|$)/i.test(i.src)))?.src
  const m = {
    id,
    title,
    about: String(server.description ?? '').slice(0, 300),
    publisher,
    ...(icon ? { icon } : {}),
    category: categoryOf(`${title} ${name.split('/')[1] ?? ''} ${server.description ?? ''}`),
    registryName: name,
    server: s,
    auth: keys.size ? { kind: 'key', keys: [...keys.values()] } : { kind: s.url ? 'oauth' : 'none' },
    ...(vars.size ? { vars: [...vars.values()] } : {}),
    ...(unsupported ? { unsupported } : {}),
    source: 'registry',
    trust: t.trust,
    vendor: t.vendor,
  }
  return m
}

/** Whether a registry answer's item is a current one (isLatest and active); items without the registry's _meta count. */
export function currentEntry(item) {
  const o = item?._meta?.['io.modelcontextprotocol.registry/official']
  return !o || (o.isLatest !== false && (o.status ?? 'active') === 'active')
}
