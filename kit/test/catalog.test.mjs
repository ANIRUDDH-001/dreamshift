// Connector names and publishers of registry entries (lib/manifest.mjs: registryId, publisherOf). Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registryId } from '../lib/catalog.mjs'
import { publisherOf, titleOf } from '../lib/manifest.mjs'

test('registryId: the title without mcp/server words', () => {
  assert.equal(registryId('com.figma.mcp/mcp', 'figma-mcp-server'), 'figma')
  assert.equal(registryId('com.netlify/mcp', 'netlify-mcp'), 'netlify')
  assert.equal(registryId('io.github.zoom/zoom-meetings', 'Zoom Meetings MCP Server'), 'zoom-meetings')
  assert.equal(registryId('com.posthog/mcp', 'PostHog'), 'posthog')
})

test('registryId: a title that is only "mcp" takes the publisher (never a bare "mcp")', () => {
  assert.equal(registryId('com.cloudflare.mcp/mcp', 'mcp'), 'cloudflare')
  assert.equal(registryId('com.notion/mcp', 'mcp'), 'notion')
  assert.equal(registryId('com.stripe/mcp', 'MCP Server'), 'stripe')
  assert.equal(registryId('io.github.acme/mcp', 'mcp'), 'acme')
})

test('publisherOf: the namespace names the publisher; a domain only where the registry verified one', () => {
  assert.deepEqual(publisherOf('com.notion/mcp'), { name: 'notion', domain: 'notion.com' })
  assert.deepEqual(publisherOf('com.cloudflare.mcp/mcp'), { name: 'cloudflare', domain: 'mcp.cloudflare.com' })
  assert.deepEqual(publisherOf('io.github.zoom/zoom-meetings'), { name: 'zoom' })
  assert.deepEqual(publisherOf('dev.dreamshift/linear'), { name: 'dreamshift', domain: 'dreamshift.dev' })
})

test('titleOf: a readable title from the name', () => {
  assert.equal(titleOf('com.notion/mcp'), 'Notion')
  assert.equal(titleOf('io.github.someone/figma-mcp-server'), 'Figma')
})
