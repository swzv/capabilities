import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mcpCatalogHandler, mcpHandler } from '../dist/index.js'
import { declare, http, invocation, project, runtime, stdio } from '../test-support/contracts.mjs'

function binding(overrides = {}) {
  return { endpoint: stdio, operation: 'tool', name: 'echo', timeoutMs: 3000, ...overrides }
}

test('MCP stdio tools exchange structured JSON arguments', async (t) => {
  const operate = mcpHandler(binding({ protocol: 'legacy' }))
  const result = await operate({ note: 'hello', details: { count: 2 } }, {}, invocation)
  assert.deepEqual(JSON.parse(result.content[0].text), { note: 'hello', details: { count: 2 } })
})

test('MCP automatic negotiation supports legacy servers', async (t) => {
  const result = await mcpHandler(binding())(null, {}, invocation)
  assert.deepEqual(JSON.parse(result.content[0].text), {})
})

test('MCP streamable HTTP reaches approved loopback endpoints', async (t) => {
  const endpoint = await http(t)
  const result = await mcpHandler(binding({ endpoint, protocol: 'legacy' }))({ message: 'via http' }, {}, invocation)
  assert.deepEqual(JSON.parse(result.content[0].text), { message: 'via http' })
})

test('MCP resources return content for the fixed URI', async (t) => {
  const resource = mcpHandler(binding({ operation: 'resource', uri: 'fixture://about', protocol: 'legacy' }))
  assert.deepEqual((await resource(null, {}, invocation)).contents, [{ uri: 'fixture://about', text: 'fixture resource' }])
})

test('MCP prompt bindings accept string arguments', async (t) => {
  const prompt = mcpHandler(binding({ operation: 'prompt', name: 'welcome', protocol: 'legacy' }))
  assert.equal((await prompt({ name: 'friend' }, {}, invocation)).messages[0].content.text, 'Hello, friend')
})

test('MCP prompts reject numeric arguments before opening a server', async (t) => {
  const prompt = mcpHandler(binding({ operation: 'prompt', name: 'welcome' }))
  await assert.rejects(prompt({ name: 3 }, {}, invocation), /arguments must be strings/)
})

test('MCP resources refuse model selected URI overrides', async (t) => {
  const resource = mcpHandler(binding({ operation: 'resource', uri: 'fixture://about' }))
  await assert.rejects(resource({ uri: 'fixture://private' }, {}, invocation), /takes no input/)
})

test('MCP tool input requires object parameters', async (t) => {
  await assert.rejects(mcpHandler(binding())(['array'], {}, invocation), /arguments must be an object/)
})

test('MCP catalogs filter names across paginated discovery', async (t) => {
  const catalog = mcpCatalogHandler({ endpoint: stdio, protocol: 'legacy', tools: ['echo'], prompts: ['welcome'], resources: ['fixture://about'] })
  const result = await catalog(null, {}, invocation)
  assert.deepEqual(result.tools.map(({ name }) => name), ['echo'])
  assert.deepEqual(result.prompts.map(({ name }) => name), ['welcome'])
  assert.deepEqual(result.resources.map(({ uri }) => uri), ['fixture://about'])
})

test('MCP catalog allowlists are fixed at host registration', async (t) => {
  const tools = ['echo']
  const catalog = mcpCatalogHandler({ endpoint: stdio, protocol: 'legacy', tools })
  tools.push('hidden')
  assert.deepEqual((await catalog(null, {}, invocation)).tools.map(({ name }) => name), ['echo'])
})

test('MCP HTTP requires HTTPS outside loopback', async (t) => {
  assert.throws(() => mcpHandler(binding({ endpoint: { transport: 'http', url: 'http://example.com/mcp' } })), /requires HTTPS/)
})

test('MCP HTTP endpoints reject embedded credentials', async (t) => {
  assert.throws(() => mcpHandler(binding({ endpoint: { transport: 'http', url: 'https://user:secret@example.com/mcp' } })), /requires HTTPS/)
})

test('MCP HTTP redirects do not reach another endpoint', async (t) => {
  let forwarded = 0
  const destination = await http(t, (_request, response) => { forwarded++; response.writeHead(500).end(); return true })
  const endpoint = await http(t, (_request, response) => { response.writeHead(307, { Location: destination.url }).end(); return true })
  const operate = mcpHandler(binding({ endpoint, protocol: 'legacy' }))
  await assert.rejects(operate(null, {}, invocation), /MCP request failed/)
  assert.equal(forwarded, 0)
})

test('MCP connector credentials use scoped runtime secrets', async (t) => {
  const { store } = await project(t)
  let requests = 0
  const endpoint = await http(t, (request, response) => {
    requests++
    if (request.headers.authorization === 'Bearer hidden-token') return false
    response.writeHead(401).end()
    return true
  })
  await declare(store, 'echo', { kind: 'tool', handler: 'mcp-echo', secrets: ['MCP_TOKEN'] })
  const host = runtime(store, {
    secret: (_invocation, name) => name === 'MCP_TOKEN' ? 'hidden-token' : undefined,
    handlers: new Map([['mcp-echo', mcpHandler(binding({ endpoint: { ...endpoint, bearerSecret: 'MCP_TOKEN' }, protocol: 'legacy' }))]]),
  })
  assert.deepEqual(await host.invoke('echo', { note: 'request' }), { ok: true })
  assert.ok(requests >= 2)
})

test('MCP protocol tool failures halt capability execution', async (t) => {
  const operate = mcpHandler(binding({ name: 'absent', protocol: 'legacy' }))
  await assert.rejects(operate(null, {}, invocation), { message: 'MCP request failed' })
})
