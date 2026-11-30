import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { AgentBridge, manifestPlugin } from '../dist/index.js'
import { readManifestFile } from '../dist/store.js'
import { declaration, manifest, project, runtime } from '../test-support/contracts.mjs'

function skill(id, instructions = id) {
  return { manifest: manifest(id, { instructions }) }
}

function tool(id, handler) {
  return { manifest: declaration(id, { kind: 'tool', handler: id }), handler }
}

async function setup(t, policy = {}) {
  const fixture = await project(t)
  const bridge = new AgentBridge(fixture.store, { authorizeLoad: () => true, ...policy })
  return { ...fixture, bridge, host: runtime(fixture.store, { bridge }) }
}

test('draining leaves active plugin resources alone', async (t) => {
  const { bridge } = await setup(t)
  await bridge.load('project', 'active', () => ({ contributions: [], dispose: () => assert.fail('active plugin disposed') }))
  await bridge.drain()
  assert.equal(bridge.listPlugins()[0].id, 'active')
})

test('draining waits for removed plugin calls to finish', async (t) => {
  const { bridge, host } = await setup(t)
  const entered = Promise.withResolvers()
  const finish = Promise.withResolvers()
  let drained = false
  await bridge.load('project', 'busy', () => ({ contributions: [tool('slow', async () => {
    entered.resolve()
    await finish.promise
    return 'done'
  })] }))
  const result = host.invoke('slow')
  await entered.promise
  bridge.remove('project', 'busy')
  const drain = bridge.drain().then(() => { drained = true })
  await Promise.resolve()
  assert.equal(drained, false)
  finish.resolve()
  assert.equal(await result, 'done')
  await drain
  assert.equal(drained, true)
})

test('draining waits for asynchronous disposal resources', async (t) => {
  const { bridge } = await setup(t)
  const cleanup = Promise.withResolvers()
  let finished = false
  await bridge.load('project', 'active', () => ({ contributions: [], dispose: async () => {
    await cleanup.promise
    finished = true
  } }))
  bridge.remove('project', 'active')
  const drain = bridge.drain()
  assert.equal(finished, false)
  cleanup.resolve()
  await drain
  assert.equal(finished, true)
})

test('draining includes asynchronous disposal error reporting', async (t) => {
  const reportEntered = Promise.withResolvers()
  const reportFinished = Promise.withResolvers()
  const { bridge } = await setup(t, { onDisposeError: async (identity, error) => {
    assert.equal(identity.id, 'active')
    assert.equal(error.message, 'broken cleanup')
    reportEntered.resolve()
    await reportFinished.promise
  } })
  await bridge.load('project', 'active', () => ({ contributions: [], dispose: () => { throw new Error('broken cleanup') } }))
  bridge.remove('project', 'active')
  let done = false
  const drain = bridge.drain().then(() => { done = true })
  await reportEntered.promise
  assert.equal(done, false)
  reportFinished.resolve()
  await drain
  assert.equal(done, true)
})

test('unrelated active calls do not delay retired plugin cleanup', async (t) => {
  const { bridge, host } = await setup(t)
  const entered = Promise.withResolvers()
  const finish = Promise.withResolvers()
  let disposed = false
  await bridge.load('project', 'idle', () => ({ contributions: [skill('idle')], dispose: () => { disposed = true } }))
  await bridge.load('project', 'busy', () => ({ contributions: [tool('slow', async () => {
    entered.resolve()
    await finish.promise
    return 'finished'
  })] }))
  const pending = host.invoke('slow')
  await entered.promise
  bridge.remove('project', 'idle')
  await bridge.drain()
  assert.equal(disposed, true)
  finish.resolve()
  assert.equal(await pending, 'finished')
})

test('workflow plans retain later steps from their original plugin revisions', async (t) => {
  const { bridge, host } = await setup(t)
  const entered = Promise.withResolvers()
  const finish = Promise.withResolvers()
  let disposed = false
  await bridge.load('project', 'steps', () => ({ contributions: [skill('ending', 'old')], dispose: () => { disposed = true } }))
  await bridge.load('project', 'workflow', () => ({ contributions: [
    tool('wait', async () => { entered.resolve(); await finish.promise; return null }),
    { manifest: declaration('run', { kind: 'workflow', steps: ['wait', 'ending'], result: 'last' }) },
  ] }))
  const pending = host.invoke('run')
  await entered.promise
  await bridge.reload('project', 'steps', () => ({ contributions: [skill('ending', 'new')] }))
  assert.equal(disposed, false)
  assert.deepEqual(await host.invoke('ending'), { instructions: 'new' })
  finish.resolve()
  assert.deepEqual(await pending, { instructions: 'old' })
  await bridge.drain()
  assert.equal(disposed, true)
})

test('preflight failures release every speculative plugin lease', async (t) => {
  const { bridge, host } = await setup(t)
  let disposed = false
  await bridge.load('project', 'bad', () => ({
    contributions: [{ manifest: declaration('run', { kind: 'workflow', steps: ['missing'] }) }],
    dispose: () => { disposed = true },
  }))
  await assert.rejects(host.invoke('run'), /Invalid step/)
  bridge.remove('project', 'bad')
  await bridge.drain()
  assert.equal(disposed, true)
})

test('identical callbacks can subscribe and unsubscribe independently', async (t) => {
  const { bridge } = await setup(t)
  let calls = 0
  const listener = () => { calls++ }
  const first = bridge.subscribe(listener)
  const second = bridge.subscribe(listener)
  first()
  await bridge.load('project', 'active', () => ({ contributions: [] }))
  assert.equal(calls, 1)
  second()
  bridge.remove('project', 'active')
  await Promise.resolve()
  assert.equal(calls, 1)
})

test('new subscriptions do not receive previously queued notifications', async (t) => {
  const { bridge } = await setup(t)
  await bridge.load('project', 'active', () => ({ contributions: [] }))
  const received = []
  const listener = (event) => { received.push(event.action) }
  const off = bridge.subscribe(listener)
  bridge.remove('project', 'active')
  off()
  bridge.subscribe(listener)
  await Promise.resolve()
  assert.deepEqual(received, [])
})

test('asynchronous listener failures are reported after the change commits', async (t) => {
  const reported = Promise.withResolvers()
  const { bridge } = await setup(t, { onChangeError: async (change, error) => reported.resolve([change.action, error.message]) })
  bridge.subscribe(async () => { throw new Error('observer failed') })
  const active = await bridge.load('project', 'active', () => ({ contributions: [] }))
  assert.deepEqual(await reported.promise, ['load', 'observer failed'])
  assert.equal(bridge.listPlugins()[0], active)
})

test('runtime discovery uses project precedence for stored capabilities', async (t) => {
  const { store, host } = await setup(t)
  await store.create('global', manifest('review', { instructions: 'global' }))
  await store.create('project', manifest('review', { instructions: 'project' }))
  const [entry] = await host.list()
  assert.equal(entry.scope, 'project')
  assert.deepEqual(await host.invoke(entry.manifest.id), { instructions: 'project' })
})

test('runtime discovery restores stored entries after removing live overlays', async (t) => {
  const { store, bridge, host } = await setup(t)
  await store.create('project', manifest('review', { instructions: 'stored' }))
  await bridge.load('project', 'extension', () => ({ contributions: [skill('review', 'live')] }))
  assert.equal((await host.list())[0].plugin.id, 'extension')
  bridge.remove('project', 'extension')
  const [entry] = await host.list()
  assert.equal(entry.manifest.instructions, 'stored')
  assert.equal(Object.hasOwn(entry, 'plugin'), false)
})

test('scoped runtime discovery distinguishes same named contributions', async (t) => {
  const { bridge, host } = await setup(t)
  await bridge.load('global', 'extension', () => ({ contributions: [skill('review', 'global')] }))
  await bridge.load('project', 'extension', () => ({ contributions: [skill('review', 'project')] }))
  assert.equal((await host.list('global'))[0].manifest.instructions, 'global')
  assert.equal((await host.list('project'))[0].manifest.instructions, 'project')
})

test('runtime discovery omits executable bindings and isolates returned metadata', async (t) => {
  const { bridge, host } = await setup(t)
  await bridge.load('project', 'extension', () => ({ contributions: [tool('echo', (value) => value)] }))
  const [entry] = await host.list()
  assert.equal(Object.hasOwn(entry, 'handler'), false)
  entry.manifest.description = 'mutated'
  assert.equal((await host.list())[0].manifest.description, 'fixture')
  assert.equal(await host.invoke('echo', 'query'), 'query')
})

test('runtime discovery sorts plugin and stored IDs together', async (t) => {
  const { store, bridge, host } = await setup(t)
  await store.create('project', manifest('middle'))
  await bridge.load('global', 'extension', () => ({ contributions: [skill('z-last'), skill('a-first')] }))
  assert.deepEqual((await host.list()).map(({ manifest }) => manifest.id), ['a-first', 'middle', 'z-last'])
})

test('plugin discovery includes active generations with no capabilities', async (t) => {
  const { bridge } = await setup(t)
  const background = await bridge.load('global', 'background', () => ({ contributions: [] }))
  await bridge.load('project', 'foreground', () => ({ contributions: [] }))
  assert.deepEqual(bridge.list(), [])
  assert.deepEqual(bridge.listPlugins('global'), [background])
  assert.equal(Object.isFrozen(background), true)
})

test('discovery APIs reject unknown scopes consistently', async (t) => {
  const { bridge, host } = await setup(t)
  assert.throws(() => bridge.list('workspace'), /Unknown capability scope/)
  assert.throws(() => bridge.listPlugins('workspace'), /Unknown capability scope/)
  await assert.rejects(host.list('workspace'), /Unknown capability scope/)
})

test('invocation pins caller data while approval is pending', async (t) => {
  const { store, bridge } = await setup(t)
  const approval = Promise.withResolvers()
  const host = runtime(store, { bridge, authorize: () => approval.promise })
  await bridge.load('project', 'extension', () => ({ contributions: [tool('echo', (value) => value)] }))
  const input = { text: ['original'] }
  const pending = host.invoke('echo', input)
  input.text[0] = 'changed'
  approval.resolve(true)
  assert.deepEqual(await pending, { text: ['original'] })
})

test('dispatch pins caller data throughout asynchronous hook authorization', async (t) => {
  const { store, bridge } = await setup(t)
  const approval = Promise.withResolvers()
  const host = runtime(store, { bridge, authorize: () => approval.promise })
  await bridge.load('project', 'extension', () => ({ contributions: [
    tool('echo', (value) => value),
    { manifest: declaration('on-save', { kind: 'hook', event: 'save', steps: ['echo'] }) },
  ] }))
  const input = { text: 'original' }
  const pending = host.dispatch('save', input)
  input.text = 'changed'
  approval.resolve(true)
  assert.deepEqual(await pending, [[{ text: 'original' }]])
})

test('invalid invocation IDs fail before touching the capability store', async (t) => {
  const { store, host } = await setup(t)
  store.list = () => assert.fail('invalid ID reached stored catalog')
  await assert.rejects(host.invoke('../review'), /Invalid capability ID/)
})

test('invalid disposal callbacks leave the prior generation active', async (t) => {
  const { bridge, host } = await setup(t)
  const current = await bridge.load('project', 'extension', () => ({ contributions: [skill('review', 'old')] }))
  await assert.rejects(bridge.reload('project', 'extension', () => ({ contributions: [skill('review', 'new')], dispose: 123 })), /Expected a plugin disposal function/)
  assert.equal(bridge.listPlugins()[0], current)
  assert.deepEqual(await host.invoke('review'), { instructions: 'old' })
})

test('grouped manifest reloads publish all changes atomically', async (t) => {
  const { bridge, host, workspace } = await setup(t)
  const first = join(workspace, 'one.json')
  const second = join(workspace, 'two.json')
  await writeFile(first, manifest('one', { instructions: 'old one' }))
  await writeFile(second, manifest('two', { instructions: 'old two' }))
  await bridge.load('project', 'extensions', manifestPlugin(first, second))
  await writeFile(first, manifest('one', { instructions: 'new one' }))
  await writeFile(second, 'invalid')
  await assert.rejects(bridge.reload('project', 'extensions'), /Invalid manifest JSON/)
  assert.deepEqual(await host.invoke('one'), { instructions: 'old one' })
  await writeFile(second, manifest('two', { instructions: 'new two' }))
  await bridge.reload('project', 'extensions')
  assert.deepEqual(await host.invoke('one'), { instructions: 'new one' })
  assert.deepEqual(await host.invoke('two'), { instructions: 'new two' })
})

test('discovery ignores filenames outside its canonical namespace', async (t) => {
  const { store, registry, workspace } = await setup(t)
  await registry.add(manifest('review'))
  await writeFile(join(registry.path, 'cap-draft@1.2.json'), 'not a release')
  assert.equal((await registry.list()).length, 1)
  const locks = join(workspace, '.capabilities', 'project')
  await mkdir(locks, { recursive: true })
  await writeFile(join(locks, 'cap-' + 'x'.repeat(64) + '.lock'), 'not a lock')
  assert.deepEqual(await store.list('project'), [])
})

test('malformed registry fingerprints fail before fetching a release', async (t) => {
  const { store } = await setup(t)
  const registry = { get: () => assert.fail('malformed digest reached release lookup') }
  await assert.rejects(store.install('project', registry, 'review', '1.0.0', 'A'.repeat(64)), /expected lowercase SHA-256/)
})

test('maximum size manifests fit their locks without expanding standalone limits', async (t) => {
  const { store, workspace } = await setup(t)
  const basic = manifest('review')
  const source = basic.padEnd(256 * 1024, ' ')
  const path = join(workspace, 'review.json')
  await writeFile(path, source)
  assert.equal((await readManifestFile(path)).length, 256 * 1024)
  await store.create('project', source)
  assert.equal((await store.list('project'))[0].manifest.id, 'review')
  await writeFile(path, source + ' ')
  await assert.rejects(readManifestFile(path), /Invalid capability file/)
})
