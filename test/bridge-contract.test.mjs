import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { AgentBridge, CapabilityStore, manifestPlugin, modulePlugin } from '../dist/index.js'
import { declaration, manifest, project, runtime } from '../test-support/contracts.mjs'

function tool(id, handler) {
  return { manifest: declaration(id, { kind: 'tool', handler: id }), handler }
}

function skill(id, instructions) {
  return { manifest: manifest(id, { instructions }) }
}

test('one runtime sees load reload and removal without recreation', async (t) => {
  const { store } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  const host = runtime(store, { bridge })
  await assert.rejects(host.invoke('echo'), /not installed/)
  await bridge.load('project', 'extra', () => ({ contributions: [tool('echo', (input) => ({ first: input }))] }))
  assert.deepEqual(await host.invoke('echo', 'hello'), { first: 'hello' })
  await bridge.reload('project', 'extra', () => ({ contributions: [tool('echo', (input) => ({ second: input }))] }))
  assert.deepEqual(await host.invoke('echo', 'hello'), { second: 'hello' })
  assert.equal(bridge.remove('project', 'extra'), true)
  await assert.rejects(host.invoke('echo'), /not installed/)
  assert.equal(bridge.remove('project', 'extra'), false)
})

test('failed reload leaves the previous generation discoverable', async (t) => {
  const { store } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  const host = runtime(store, { bridge })
  const first = await bridge.load('project', 'extra', () => ({ contributions: [skill('review', 'old')] }))
  await assert.rejects(bridge.reload('project', 'extra', () => { throw new Error('broken factory') }), /broken factory/)
  assert.equal(bridge.list()[0].plugin.revision, first.revision)
  assert.deepEqual(await host.invoke('review'), { instructions: 'old' })
})

test('superseded generations dispose only after in-flight calls finish', async (t) => {
  const { store } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  const host = runtime(store, { bridge })
  const started = Promise.withResolvers()
  const unblock = Promise.withResolvers()
  const disposed = Promise.withResolvers()
  let count = 0
  await bridge.load('project', 'extra', () => ({
    contributions: [tool('echo', async () => { started.resolve(); await unblock.promise; return 'original' })],
    dispose: () => { count++; disposed.resolve() },
  }))
  const call = host.invoke('echo')
  await started.promise
  await bridge.reload('project', 'extra', () => ({ contributions: [tool('echo', () => 'new')] }))
  assert.equal(await host.invoke('echo'), 'new')
  assert.equal(count, 0)
  unblock.resolve()
  assert.equal(await call, 'original')
  await disposed.promise
  assert.equal(count, 1)
})

test('removal immediately hides a busy plugin and disposes it after drain', async (t) => {
  const { store } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  const host = runtime(store, { bridge })
  const started = Promise.withResolvers()
  const unblock = Promise.withResolvers()
  const disposed = Promise.withResolvers()
  await bridge.load('project', 'extra', () => ({
    contributions: [tool('echo', async () => { started.resolve(); await unblock.promise; return 'finished' })],
    dispose: disposed.resolve,
  }))
  const call = host.invoke('echo')
  await started.promise
  bridge.remove('project', 'extra')
  assert.deepEqual(bridge.list(), [])
  await assert.rejects(host.invoke('echo'), /not installed/)
  unblock.resolve()
  assert.equal(await call, 'finished')
  await disposed.promise
})

test('load policy runs before any external plugin factory', async (t) => {
  const { store } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => false })
  await assert.rejects(bridge.load('project', 'extra', () => assert.fail('factory executed')), /load denied/)
  assert.deepEqual(bridge.list(), [])
})

test('duplicate contributions reject the whole generation and dispose it', async (t) => {
  const { store } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  await bridge.load('project', 'first', () => ({ contributions: [skill('taken', 'original')] }))
  const disposed = Promise.withResolvers()
  await assert.rejects(bridge.load('project', 'second', () => ({
    contributions: [skill('unique', 'unpublished'), skill('taken', 'conflict')], dispose: disposed.resolve,
  })), /Duplicate live capability/)
  await disposed.promise
  assert.deepEqual(bridge.list().map(({ manifest }) => manifest.id), ['taken'])
})

test('unchanged declarations receive new approval identities after code reload', async (t) => {
  const { store } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  const requests = []
  const host = runtime(store, { bridge, authorize: (request) => { requests.push(request); return true } })
  await bridge.load('project', 'extra', () => ({ contributions: [tool('echo', () => 'one')] }))
  assert.equal(await host.invoke('echo'), 'one')
  await bridge.reload('project', 'extra', () => ({ contributions: [tool('echo', () => 'two')] }))
  assert.equal(await host.invoke('echo'), 'two')
  assert.notEqual(requests[0].digest, requests[1].digest)
  assert.notEqual(requests[0].plugin.revision, requests[1].plugin.revision)
})

test('plugin scopes resolve independently and discovery copies manifest data', async (t) => {
  const { store } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  const host = runtime(store, { bridge })
  await bridge.load('global', 'extra', () => ({ contributions: [skill('review', 'global')] }))
  await bridge.load('project', 'extra', () => ({ contributions: [skill('review', 'project')] }))
  bridge.list('project')[0].manifest.instructions = 'mutated'
  assert.deepEqual(await host.invoke('review'), { instructions: 'project' })
  assert.deepEqual(await host.invoke('review', null, 'global'), { instructions: 'global' })
})

test('change subscribers can refresh skills after committed mutations', async (t) => {
  const { store } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  const events = []
  const removed = Promise.withResolvers()
  const off = bridge.subscribe(({ action, plugin }) => {
    events.push([action, plugin.id, bridge.list().length])
    if (action === 'remove') removed.resolve()
  })
  await bridge.load('project', 'extra', () => ({ contributions: [skill('review', 'initial')] }))
  await bridge.reload('project', 'extra')
  bridge.remove('project', 'extra')
  await removed.promise
  off()
  assert.deepEqual(events, [['load', 'extra', 1], ['reload', 'extra', 1], ['remove', 'extra', 0]])
})

test('external skill files reload as data in the same runtime', async (t) => {
  const { store, workspace } = await project(t)
  const path = join(workspace, 'skill.json')
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  const host = runtime(store, { bridge })
  await writeFile(path, manifest('review', { instructions: 'first' }))
  await bridge.load('project', 'skills', manifestPlugin(path))
  assert.deepEqual(await host.invoke('review'), { instructions: 'first' })
  await writeFile(path, manifest('review', { instructions: 'second' }))
  await bridge.reload('project', 'skills')
  assert.deepEqual(await host.invoke('review'), { instructions: 'second' })
})

test('external ESM entry modules reload changed code in process', async (t) => {
  const { store, workspace } = await project(t)
  const path = join(workspace, 'plugin.mjs')
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  const host = runtime(store, { bridge })
  const source = (result) => 'export default () => ({ contributions: [{ manifest: ' +
    JSON.stringify(declaration('echo', { kind: 'tool', handler: 'echo' })) + ', handler: () => ' + JSON.stringify(result) + ' }] })'
  await writeFile(path, source('first'))
  await bridge.load('project', 'external', modulePlugin(path))
  assert.equal(await host.invoke('echo'), 'first')
  await writeFile(path, source('second'))
  await bridge.reload('project', 'external')
  assert.equal(await host.invoke('echo'), 'second')
})

test('busy plugin IDs reject overlapping reload or removal requests', async (t) => {
  const { store } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  const ready = Promise.withResolvers()
  const first = bridge.load('project', 'extra', async () => {
    await ready.promise
    return { contributions: [skill('review', 'ready')] }
  })
  await assert.rejects(bridge.reload('project', 'extra'), /update in progress/)
  assert.throws(() => bridge.remove('project', 'extra'), /update in progress/)
  ready.resolve()
  await first
})

test('bridge and runtime reject different backing stores', async (t) => {
  const { store, workspace } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  assert.throws(() => runtime(new CapabilityStore({ projectRoot: workspace }), { bridge }), /share the same store/)
})

test('plugin hooks delegate to external tools and agents through the active bridge', async (t) => {
  const { store } = await project(t)
  const bridge = new AgentBridge(store, { authorizeLoad: () => true })
  const host = runtime(store, { bridge })
  await bridge.load('project', 'extensions', () => ({
    contributions: [
      tool('format', ({ title }) => title.trim()),
      { manifest: declaration('review', { kind: 'agent', handler: 'external-agent' }), handler: (input) => ({ reviewed: input }) },
      { manifest: declaration('on-save', { kind: 'hook', event: 'save', result: 'last',
        steps: ['format', { capability: 'review', input: 'previous' }],
      }) },
    ],
  }))
  assert.deepEqual(await host.dispatch('save', { title: ' draft ' }), [{ reviewed: 'draft' }])
  bridge.remove('project', 'extensions')
  assert.deepEqual(await host.dispatch('save', { title: ' draft ' }), [])
})

test('disposal errors reach the host after a plugin is removed', async (t) => {
  const { store } = await project(t)
  const reported = Promise.withResolvers()
  const bridge = new AgentBridge(store, {
    authorizeLoad: () => true,
    onDisposeError: (plugin, error) => reported.resolve({ plugin, error }),
  })
  const failure = new Error('cleanup failed')
  const plugin = await bridge.load('project', 'skill', () => ({
    contributions: [skill('review', 'text')],
    dispose: async () => { throw failure },
  }))
  assert.equal(bridge.remove('project', 'skill'), true)
  assert.deepEqual(await reported.promise, { plugin, error: failure })
  assert.deepEqual(bridge.list(), [])
})
