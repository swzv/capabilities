import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workspaceHandlers } from '../dist/index.js'
import { declare, manifest, project, runtime } from '../test-support/contracts.mjs'

test('host handlers receive the frozen approved identity', async (t) => {
  const { store } = await project(t)
  const installed = await declare(store, 'echo', { kind: 'tool', handler: 'echo' })
  const host = runtime(store, { handlers: new Map([['echo', (input, _secrets, identity) => {
    assert.equal(Object.isFrozen(identity), true)
    assert.equal(Object.isFrozen(identity.secrets), true)
    return [input, identity.id, identity.root, identity.digest, identity.handler]
  }]]) })
  assert.deepEqual(await host.invoke('echo', 'message'), ['message', 'echo', installed.root, installed.digest, 'echo'])
})

test('subagents use their own registration namespace', async (t) => {
  const { store } = await project(t)
  await declare(store, 'writer', { kind: 'agent', handler: 'shared' })
  await declare(store, 'printer', { kind: 'tool', handler: 'shared' })
  const host = runtime(store, {
    handlers: new Map([['shared', () => 'tool']]),
    agents: new Map([['shared', (input) => ({ delegated: input })]]),
  })
  assert.deepEqual(await host.invoke('writer', 'task'), { delegated: 'task' })
  assert.equal(await host.invoke('printer'), 'tool')
})

test('legacy subagent registrations still use the handlers map', async (t) => {
  const { store } = await project(t)
  await declare(store, 'writer', { kind: 'agent', handler: 'legacy' })
  const host = runtime(store, { handlers: new Map([['legacy', (input) => ({ legacy: input })]]) })
  assert.deepEqual(await host.invoke('writer', 23), { legacy: 23 })
})

test('tool invocation cannot consume subagent registrations', async (t) => {
  const { store } = await project(t)
  await declare(store, 'echo', { kind: 'tool', handler: 'shared' })
  const host = runtime(store, { agents: new Map([['shared', () => assert.fail('wrong namespace')]]) })
  await assert.rejects(host.invoke('echo'), /Missing host handler/)
})

test('runtime snapshots registered host mappings', async (t) => {
  const { store } = await project(t)
  await declare(store, 'echo', { kind: 'tool', handler: 'echo' })
  const handlers = new Map([['echo', () => 'original']])
  const host = runtime(store, { handlers })
  handlers.set('echo', () => 'changed')
  assert.equal(await host.invoke('echo'), 'original')
})

test('previous workflow results flow into the next capability', async (t) => {
  const { store } = await project(t)
  await declare(store, 'pipeline', { kind: 'workflow', steps: ['up', { capability: 'suffix', input: 'previous' }] })
  await declare(store, 'up', { kind: 'tool', handler: 'up' })
  await declare(store, 'suffix', { kind: 'agent', handler: 'suffix' })
  const host = runtime(store, { handlers: new Map([['up', (value) => value.toUpperCase()]]), agents: new Map([['suffix', (value) => value + '!']]) })
  assert.deepEqual(await host.invoke('pipeline', 'yes'), ['YES', 'YES!'])
})

test('structured workflow steps can suppress caller input', async (t) => {
  const { store } = await project(t)
  await declare(store, 'compose', { kind: 'command', steps: [{ capability: 'echo', input: 'none' }] })
  await declare(store, 'echo', { kind: 'tool', handler: 'echo' })
  const host = runtime(store, { handlers: new Map([['echo', (input) => input]]) })
  assert.deepEqual(await host.invoke('compose', { internal: true }), [null])
})

test('the first workflow step sees null as its previous result', async (t) => {
  const { store } = await project(t)
  await declare(store, 'compose', { kind: 'workflow', steps: [{ capability: 'echo', input: 'previous' }] })
  await declare(store, 'echo', { kind: 'tool', handler: 'echo' })
  const host = runtime(store, { handlers: new Map([['echo', (input) => input]]) })
  assert.deepEqual(await host.invoke('compose', 5), [null])
})

test('an explicit original selector restores the caller payload', async (t) => {
  const { store } = await project(t)
  await declare(store, 'compose', { kind: 'workflow', steps: [{ capability: 'echo', input: 'none' }, { capability: 'echo', input: 'original' }] })
  await declare(store, 'echo', { kind: 'tool', handler: 'echo' })
  const host = runtime(store, { handlers: new Map([['echo', (input) => input]]) })
  assert.deepEqual(await host.invoke('compose', 5), [null, 5])
})

test('last result projection returns the final value without an array', async (t) => {
  const { store } = await project(t)
  await declare(store, 'compose', { kind: 'workflow', steps: ['first', 'last'], result: 'last' })
  await store.create('project', manifest('first', { instructions: 'first' }))
  await store.create('project', manifest('last', { instructions: 'last' }))
  assert.deepEqual(await runtime(store).invoke('compose'), { instructions: 'last' })
})

test('duplicate workflow occurrences authorize once but execute twice', async (t) => {
  const { store } = await project(t)
  await declare(store, 'compose', { kind: 'workflow', steps: ['echo', 'echo'] })
  await declare(store, 'echo', { kind: 'tool', handler: 'echo' })
  const approvals = []
  let called = 0
  const host = runtime(store, {
    authorize: ({ id }) => { approvals.push(id); return true },
    handlers: new Map([['echo', () => ++called]]),
  })
  assert.deepEqual(await host.invoke('compose'), [1, 2])
  assert.deepEqual(approvals, ['compose', 'echo'])
})

test('runtime rejects excessive execution plans before approvals', async (t) => {
  const { store } = await project(t)
  await declare(store, 'compose', { kind: 'workflow', steps: Array(256).fill('echo') })
  await store.create('project', manifest('echo'))
  const host = runtime(store, { authorize: () => assert.fail('oversized plan reached authorization') })
  await assert.rejects(host.invoke('compose'), /exceeds 256/)
})

test('runtime rejects hooks as nested steps before approvals', async (t) => {
  const { store } = await project(t)
  await declare(store, 'compose', { kind: 'workflow', steps: ['on-save'] })
  await declare(store, 'on-save', { kind: 'hook', event: 'save', steps: ['unused'] })
  const host = runtime(store, { authorize: () => assert.fail('invalid plan reached authorization') })
  await assert.rejects(host.invoke('compose'), /Invalid step on-save/)
})

test('missing dependencies fail preflight before any handler executes', async (t) => {
  const { store } = await project(t)
  await declare(store, 'compose', { kind: 'command', steps: ['echo', 'missing'] })
  await declare(store, 'echo', { kind: 'tool', handler: 'echo' })
  const host = runtime(store, { handlers: new Map([['echo', () => assert.fail('executed an incomplete plan')]]) })
  await assert.rejects(host.invoke('compose'), /Invalid step missing/)
})

test('failed handlers stop later workflow steps', async (t) => {
  const { store } = await project(t)
  await declare(store, 'compose', { kind: 'workflow', steps: ['failed', 'later'] })
  await declare(store, 'failed', { kind: 'tool', handler: 'failed' })
  await declare(store, 'later', { kind: 'tool', handler: 'later' })
  const host = runtime(store, { handlers: new Map([
    ['failed', () => { throw new Error('operation failed') }],
    ['later', () => assert.fail('later step executed')],
  ]) })
  await assert.rejects(host.invoke('compose'), /operation failed/)
})

test('hook dispatch orders global work before project work', async (t) => {
  const { store } = await project(t)
  await store.create('global', manifest('value', { instructions: 'global' }))
  await store.create('project', manifest('value', { instructions: 'project' }))
  await declare(store, 'z-hook', { kind: 'hook', event: 'save', steps: ['value'], result: 'last' }, 'global')
  await declare(store, 'a-hook', { kind: 'hook', event: 'save', steps: ['value'], result: 'last' }, 'project')
  assert.deepEqual(await runtime(store).dispatch('save'), [{ instructions: 'global' }, { instructions: 'project' }])
})

test('workspace adapters still require capability approval first', async (t) => {
  const { store, workspace } = await project(t)
  await declare(store, 'writer', { kind: 'tool', handler: 'write-file' })
  const host = runtime(store, {
    authorize: () => false,
    handlers: workspaceHandlers({ root: workspace, authorize: () => assert.fail('file approval requested after capability denial') }),
  })
  await assert.rejects(host.invoke('writer', { path: 'notes.txt', text: 'hello' }), /Capability denied/)
})
