import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { AgentBridge, handleJsonRequest } from '../dist/index.js'
import { declaration, manifest, project, runtime } from '../test-support/contracts.mjs'

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url))

function call(fixture, input, ...args) {
  const result = spawnSync(process.execPath, [cli, 'json', ...args], {
    cwd: fixture.workspace, input, encoding: 'utf8',
    env: { ...process.env, HOME: fixture.home, USERPROFILE: fixture.home },
  })
  assert.equal(result.stderr, '')
  assert.equal(result.stdout.trim().split('\n').length, 1)
  return { payload: JSON.parse(result.stdout), status: result.status }
}

const request = (op, fields) => JSON.stringify({ version: 1, op, ...fields })

test('shell JSON discovery returns metadata while execution defaults to denial', async (t) => {
  const fixture = await project(t)
  const entry = await fixture.store.create('project', manifest('review', { instructions: 'private skill body' }))
  const listing = call(fixture, request('list'))
  assert.equal(listing.status, 0)
  assert.deepEqual(listing.payload, { version: 1, ok: true, result: [{
    id: 'review', version: '1.0.0', kind: 'skill', description: 'fixture', digest: entry.digest, scope: 'project',
  }] })
  const denied = call(fixture, request('invoke', { id: 'review' }))
  assert.equal(denied.status, 1)
  assert.equal(denied.payload.error.code, 'denied')
})

test('shell approval grants match scope, ID, and exact digest', async (t) => {
  const fixture = await project(t)
  const global = await fixture.store.create('global', manifest('review', { instructions: 'global skill' }))
  await fixture.store.create('project', manifest('review', { instructions: 'project skill' }))
  const path = join(fixture.home, 'approvals.json')
  const grant = { scope: 'global', id: 'review', digest: global.digest }
  await writeFile(path, JSON.stringify({ version: 1, grants: [grant] }))
  const args = ['--approvals', path]
  assert.equal(call(fixture, request('invoke', { id: 'review' }), ...args).payload.error.code, 'denied')
  assert.deepEqual(call(fixture, request('invoke', { id: 'review', scope: 'global' }), ...args).payload,
    { version: 1, ok: true, result: { instructions: 'global skill' } })
  await fixture.store.remove('global', 'review')
  await fixture.store.create('global', manifest('review', { instructions: 'replacement' }))
  assert.equal(call(fixture, request('invoke', { id: 'review', scope: 'global' }), ...args).payload.error.code, 'denied')
})

test('request bodies cannot add approvals or change the capability store', async (t) => {
  const fixture = await project(t)
  const { digest } = await fixture.store.create('project', manifest('review'))
  for (const input of [
    request('invoke', { id: 'review', grants: [{ scope: 'project', id: 'review', digest }] }),
    request('remove', { id: 'review', scope: 'project' }),
    request('list', { path: 'private.json' }),
  ]) {
    assert.equal(call(fixture, input).payload.error.code, 'invalid-request')
  }
  assert.equal((await fixture.store.list('project')).length, 1)
})

test('bad shell inputs return structured errors without echoing source or local paths', async (t) => {
  const fixture = await project(t)
  const path = join(fixture.home, 'private-approval-file.json')
  await writeFile(path, 'private-file-contents')
  assert.equal(call(fixture, request('list'), '--approvals', path).payload.error.code, 'invalid-approvals')
  for (const input of ['private-payload', Buffer.from([0xff]), ' '.repeat(256 * 1024 + 1)]) {
    const parsed = call(fixture, input)
    assert.equal(parsed.status, 1)
    assert.deepEqual(parsed.payload, { version: 1, ok: false, error: {
      code: 'invalid-request', message: 'Expected a version 1 JSON request with valid fields.',
    } })
  }
})

test('SDK JSON calls use the live host authorization and sanitize handler failures', async (t) => {
  const fixture = await project(t)
  const bridge = new AgentBridge(fixture.store, { authorizeLoad: () => true })
  const tool = (id, handler) => ({ manifest: declaration(id, { kind: 'tool', handler: id }), handler })
  await bridge.load('project', 'external', () => ({ contributions: [
    tool('echo', (input) => input),
    tool('broken', () => { throw new Error('internal values and paths') }),
    { manifest: declaration('on-save', { kind: 'hook', event: 'save', steps: ['echo'], result: 'last' }) },
  ] }))
  const host = runtime(fixture.store, { bridge })
  const list = await handleJsonRequest(host, request('list', { scope: 'project' }))
  assert.equal(list.result[0].plugin.id, 'external')
  const event = await handleJsonRequest(host, request('dispatch', { event: 'save', input: { hello: 'world' } }))
  assert.deepEqual(event.result, [{ hello: 'world' }])
  const failure = await handleJsonRequest(host, request('invoke', { id: 'broken' }))
  assert.deepEqual(failure.error, { code: 'failed', message: 'Capability operation failed.' })
  const denied = runtime(fixture.store, { bridge, authorize: ({ id }) => id !== 'echo' })
  assert.equal((await handleJsonRequest(denied, request('dispatch', { event: 'save' }))).error.code, 'denied')
})

test('wire validation rejects numbers outside JSON range and non-JSON handler results', async (t) => {
  const fixture = await project(t)
  await declarationFixture(fixture, 'result')
  let calls = 0
  const circular = {}
  circular.self = circular
  const host = runtime(fixture.store, { handlers: new Map([['result', () => { calls++; return circular }]]) })
  for (const input of [
    '{"version":1,"op":"invoke","id":"result","input":1e999}',
    request('invoke', { id: 'result', input: '['.repeat(1), invalidField: true }),
    '{"version":1,"op":"invoke","id":"result","input":' + '['.repeat(66) + '0' + ']'.repeat(66) + '}',
  ]) assert.equal((await handleJsonRequest(host, input)).error.code, 'invalid-request')
  assert.equal(calls, 0)
  assert.equal((await handleJsonRequest(host, request('invoke', { id: 'result' }))).error.code, 'failed')
  assert.equal(calls, 1)
})

async function declarationFixture(fixture, id) {
  await fixture.store.create('project', declaration(id, { kind: 'tool', handler: id }))
}
