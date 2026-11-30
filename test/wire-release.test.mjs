import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handleJsonRequest } from '../dist/index.js'

const text = (op, params = {}) => JSON.stringify({ version: 1, op, ...params })
const noRuntime = new Proxy({}, { get: () => assert.fail('invalid request reached runtime') })

test('wire rejects missing protocol version', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"op\":\"list\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects unsupported protocol version', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":2,\"op\":\"list\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects string protocol version', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":\"1\",\"op\":\"list\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects missing operation', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects unknown operation', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"remove\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects numeric operation', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":7}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects top level null', async () => {
  const reply = await handleJsonRequest(noRuntime, "null")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects top level array', async () => {
  const reply = await handleJsonRequest(noRuntime, "[]")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects top level string', async () => {
  const reply = await handleJsonRequest(noRuntime, "\"list\"")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects top level boolean', async () => {
  const reply = await handleJsonRequest(noRuntime, "true")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects trailing JSON document', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"info\"}\n{}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects UTF8 byte order mark', async () => {
  const reply = await handleJsonRequest(noRuntime, "\uFEFF{\"version\":1,\"op\":\"info\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects info request scope', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"info\",\"scope\":\"project\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects info request input', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"info\",\"input\":null}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects list scope null', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"list\",\"scope\":null}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects list scope numeric', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"list\",\"scope\":1}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects list scope uppercase', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"list\",\"scope\":\"PROJECT\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects list request id', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"list\",\"id\":\"skill\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects plan without an ID', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"plan\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects plan with uppercase ID', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"plan\",\"id\":\"Skill\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects plan with path as ID', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"plan\",\"id\":\"./skill\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects plan with unsupported scope', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"plan\",\"id\":\"skill\",\"scope\":\"user\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects plan with an input field', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"plan\",\"id\":\"skill\",\"input\":{}}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects event plan without an event', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"plan-event\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects event plan with an invalid event', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"plan-event\",\"event\":\"on:save\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects event plan with a scope', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"plan-event\",\"event\":\"save\",\"scope\":\"global\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects event plan with input', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"plan-event\",\"event\":\"save\",\"input\":null}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects invocation with numeric ID', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"invoke\",\"id\":1}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects invocation with array ID', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"invoke\",\"id\":[\"skill\"]}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects invocation with blank ID', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"invoke\",\"id\":\"\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects invocation with excess ID length', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"invoke\",\"id\":\"ssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssss\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects invocation with request supplied timeout', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"invoke\",\"id\":\"skill\",\"timeoutMs\":2}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects dispatch with invalid event case', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"dispatch\",\"event\":\"Save\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects dispatch with a capability ID', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"dispatch\",\"event\":\"save\",\"id\":\"skill\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects dispatch with an explicit scope', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"dispatch\",\"event\":\"save\",\"scope\":\"project\"}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects dispatch with a non-finite number', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"dispatch\",\"event\":\"save\",\"input\":-1e999}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('wire rejects request with a top level prototype field', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"version\":1,\"op\":\"list\",\"__proto__\":{\"scope\":\"global\"}}")
  assert.equal(reply.error.code, 'invalid-request')
})

test('protocol info remains available without a capability store', async () => {
  const reply = await handleJsonRequest(noRuntime, text('info'))
  assert.deepEqual(reply.result, {
    protocol: 1, operations: ['info', 'list', 'plan', 'plan-event', 'invoke', 'dispatch'],
    maxRequestBytes: 262144, maxResponseBytes: 1048576,
  })
})

test('wire preview forwards explicit global scope', async () => {
  const host = { plan: async (name, scope) => { assert.deepEqual([name, scope], ['review', 'global']); return [] } }
  assert.deepEqual((await handleJsonRequest(host, text('plan', { id: 'review', scope: 'global' }))).result, [])
})

test('wire event preview preserves the requested event ID', async () => {
  const host = { planDispatch: async (event) => { assert.equal(event, 'before-save'); return [] } }
  assert.deepEqual((await handleJsonRequest(host, text('plan-event', { event: 'before-save' }))).result, [])
})

test('wire preserves falsy approval payload values', async () => {
  const host = { invoke: async (_id, value) => value }
  for (const input of [false, 0, '', null]) {
    assert.equal((await handleJsonRequest(host, text('invoke', { id: 'review', input }))).result, input)
  }
})

test('wire special payload keys stay ordinary input data', async () => {
  const host = { invoke: async (_id, value) => {
    assert.equal(Object.hasOwn(value, '__proto__'), true)
    assert.equal(Object.getPrototypeOf(value), Object.prototype)
    return value
  } }
  const reply = await handleJsonRequest(host, '{"version":1,"op":"invoke","id":"review","input":{"__proto__":"data"}}')
  assert.equal(Object.getOwnPropertyDescriptor(reply.result, '__proto__').value, 'data')
})

test('wire preview strips private roots handlers and secret names', async () => {
  const host = { plan: async () => [{ id: 'review', version: '1.0.0', scope: 'project', kind: 'tool',
    digest: 'a'.repeat(64), root: 'private', handler: 'internal', secrets: ['TOKEN'],
    plugin: { id: 'plugin', revision: 'revision', root: 'private' },
  }] }
  const entry = (await handleJsonRequest(host, text('plan', { id: 'review' }))).result[0]
  assert.deepEqual(Object.keys(entry).sort(), ['digest', 'id', 'kind', 'plugin', 'scope', 'version'])
  assert.deepEqual(entry.plugin, { id: 'plugin', revision: 'revision' })
})
