import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { AgentBridge, handleJsonRequest, modulePlugin } from '../dist/index.js'
import { declaration, declare, manifest, project, runtime } from '../test-support/contracts.mjs'

const skill = (id, instructions = id) => ({ manifest: manifest(id, { instructions }) })
const tool = (id, handler, fields) => ({ manifest: declaration(id, { kind: 'tool', handler: id, ...fields }), handler })
const comp = (id, fields) => ({ manifest: declaration(id, fields) })
const aborted = () => AbortSignal.abort('private reason')

async function setup(t, policy = {}) {
  const fixture = await project(t)
  const bridge = new AgentBridge(fixture.store, { authorizeLoad: () => true, ...policy })
  return { ...fixture, bridge, host: runtime(fixture.store, { bridge }) }
}

test('planning a skill exposes its exact grant digest without applying authorization', async (t) => {
  const { store } = await setup(t)
  const saved = await store.create('project', manifest('read'))
  const host = runtime(store, { authorize: () => assert.fail('plan asked for authorization') })
  const [entry] = await host.plan('read')
  assert.deepEqual([entry.scope, entry.id, entry.digest], ['project', 'read', saved.digest])
})

test('planning resolves global explicitly despite project shadowing', async (t) => {
  const { store, host } = await setup(t)
  const global = await store.create('global', manifest('read'))
  await store.create('project', manifest('read', { instructions: 'different' }))
  assert.equal((await host.plan('read', 'global'))[0].digest, global.digest)
})

test('planning prefers project declarations with an omitted scope', async (t) => {
  const { store, host } = await setup(t)
  await store.create('global', manifest('read'))
  const local = await store.create('project', manifest('read', { instructions: 'project' }))
  assert.equal((await host.plan('read'))[0].digest, local.digest)
})

test('planning global workflows resolves only global steps', async (t) => {
  const { store, host } = await setup(t)
  const original = await store.create('global', manifest('read'))
  await store.create('project', manifest('read', { instructions: 'project' }))
  await declare(store, 'build', { kind: 'workflow', steps: ['read'] }, 'global')
  const step = (await host.plan('build'))[1]
  assert.deepEqual([step.scope, step.digest], ['global', original.digest])
})

test('planning project workflows can resolve global fallback steps', async (t) => {
  const { store, host } = await setup(t)
  const global = await store.create('global', manifest('read'))
  await declare(store, 'build', { kind: 'workflow', steps: ['read'] })
  const step = (await host.plan('build'))[1]
  assert.equal(step.digest, global.digest)
})

test('planning de-duplicates approvals across nested workflows', async (t) => {
  const { store, host } = await setup(t)
  await store.create('project', manifest('read'))
  await declare(store, 'nested', { kind: 'workflow', steps: ['read'] })
  await declare(store, 'build', { kind: 'workflow', steps: ['read', 'nested', 'read'] })
  assert.deepEqual((await host.plan('build')).map(({ id }) => id), ['build', 'read', 'nested'])
})

test('planning exposes an active live plugin revision', async (t) => {
  const { bridge, host } = await setup(t)
  const generation = await bridge.load('project', 'overrides', () => ({ contributions: [skill('read')] }))
  const [entry] = await host.plan('read')
  assert.equal(entry.plugin, generation)
})

test('planning after reload exposes a different approval digest', async (t) => {
  const { bridge, host } = await setup(t)
  await bridge.load('project', 'extension', () => ({ contributions: [skill('read')] }))
  const before = (await host.plan('read'))[0].digest
  await bridge.reload('project', 'extension')
  assert.notEqual((await host.plan('read'))[0].digest, before)
})

test('planning missing capabilities returns a typed not found error', async (t) => {
  const { host } = await setup(t)
  await assert.rejects(host.plan('missing'), { code: 'not-found' })
})

test('planning a hook requires the event entry point', async (t) => {
  const { store, host } = await setup(t)
  await store.create('project', manifest('read'))
  await declare(store, 'on-save', { kind: 'hook', event: 'save', steps: ['read'] })
  await assert.rejects(host.plan('on-save'), /Dispatch the hook event/)
})

test('planning preserves deterministic order for hook scopes and IDs', async (t) => {
  const { store, host } = await setup(t)
  await store.create('global', manifest('shared'))
  await declare(store, 'z-hook', { kind: 'hook', event: 'save', steps: ['shared'] }, 'global')
  await declare(store, 'a-hook', { kind: 'hook', event: 'save', steps: ['shared'] }, 'global')
  await declare(store, 'b-hook', { kind: 'hook', event: 'save', steps: ['shared'] })
  assert.deepEqual((await host.planDispatch('save')).map(({ scope, id }) => [scope, id]),
    [['global','a-hook'],['global','shared'],['global','z-hook'],['project','b-hook']])
})

test('planning an event with no matching hooks returns no approvals', async (t) => {
  const { host } = await setup(t)
  assert.deepEqual(await host.planDispatch('unregistered'), [])
})

test('planning never calls a host secret provider', async (t) => {
  const { store } = await setup(t)
  await declare(store, 'read', { kind: 'tool', handler: 'read', secrets: ['TOKEN', 'TOKEN'] })
  const host = runtime(store, { secret: () => assert.fail('secret resolution during planning'),
    handlers: new Map([['read', () => assert.fail('handler ran during planning')]]) })
  assert.deepEqual((await host.plan('read'))[0].secrets, ['TOKEN'])
})

test('planning rejects unregistered executable handlers before authorization', async (t) => {
  const { store, host } = await setup(t)
  await declare(store, 'missing', { kind: 'agent', handler: 'external' })
  await assert.rejects(host.plan('missing'), /Missing host handler/)
})

test('planning rejects invalid workflow edges before running approval callbacks', async (t) => {
  const { store } = await setup(t)
  await declare(store, 'broken', { kind: 'workflow', steps: ['missing'] })
  const host = runtime(store, { authorize: () => assert.fail('invalid plan requested approval') })
  await assert.rejects(host.plan('broken'), /Invalid step missing/)
})

test('planning rejects cycles shared by nested compositions', async (t) => {
  const { store, host } = await setup(t)
  await declare(store, 'first', { kind: 'workflow', steps: ['next'] })
  await declare(store, 'next', { kind: 'command', steps: ['first'] })
  await assert.rejects(host.plan('first'), /Capability cycle/)
})

test('planning validates IDs before accessing the store', async (t) => {
  const { store, host } = await setup(t)
  store.list = () => assert.fail('invalid ID touched storage')
  await assert.rejects(host.plan('bad/name'), /Invalid capability ID/)
})

test('planning validates explicit scope before accessing the store', async (t) => {
  const { store, host } = await setup(t)
  store.list = () => assert.fail('invalid scope touched storage')
  await assert.rejects(host.plan('read', 'user'), /Unknown capability scope/)
})

test('event planning validates event IDs before accessing the store', async (t) => {
  const { store, host } = await setup(t)
  store.list = () => assert.fail('invalid event touched storage')
  await assert.rejects(host.planDispatch('on:save'), /Invalid hook event/)
})

test('aborted invocation stops before store lookup', async (t) => {
  const { store, host } = await setup(t)
  store.list = () => assert.fail('cancelled call touched storage')
  await assert.rejects(host.invoke('read', null, undefined, { signal: aborted() }), { code: 'cancelled' })
})

test('aborted dispatch stops before checking hook registrations', async (t) => {
  const { store, host } = await setup(t)
  store.list = () => assert.fail('cancelled hook touched storage')
  await assert.rejects(host.dispatch('save', null, { signal: aborted() }), { code: 'cancelled' })
})

test('cancellation stays sanitized through the JSON adapter', async (t) => {
  const { host } = await setup(t)
  const reply = await handleJsonRequest(host, '{"version":1,"op":"invoke","id":"read"}', { signal: aborted() })
  assert.deepEqual(reply.error, { code: 'cancelled', message: 'Capability operation cancelled.' })
})

test('cancellation is checked after capability storage lookup', async (t) => {
  const { store, host } = await setup(t)
  await store.create('project', manifest('read'))
  const controller = new AbortController()
  const read = store.list.bind(store)
  store.list = async (scope) => {
    const entries = await read(scope)
    controller.abort()
    return entries
  }
  await assert.rejects(host.invoke('read', null, undefined, { signal: controller.signal }), { code: 'cancelled' })
})

test('approval receives the same cancellation signal as its invocation', async (t) => {
  const { store } = await setup(t)
  await store.create('project', manifest('read'))
  const controller = new AbortController()
  const host = runtime(store, { authorize: (_approval, signal) => {
    assert.equal(signal, controller.signal)
    return true
  } })
  assert.deepEqual(await host.invoke('read', null, undefined, { signal: controller.signal }), { instructions: 'hello' })
})

test('cancellation after approval prevents side effects', async (t) => {
  const { store } = await setup(t)
  await declare(store, 'read', { kind: 'tool', handler: 'read' })
  const controller = new AbortController()
  const host = runtime(store, { authorize: () => { controller.abort(); return true },
    handlers: new Map([['read', () => assert.fail('cancelled handler executed')]]) })
  await assert.rejects(host.invoke('read', null, undefined, { signal: controller.signal }), { code: 'cancelled' })
})

test('cancellation takes precedence over a rejecting authorization callback', async (t) => {
  const { store } = await setup(t)
  await store.create('project', manifest('read'))
  const controller = new AbortController()
  const host = runtime(store, { authorize: async () => { controller.abort(); throw new Error('private') } })
  await assert.rejects(host.invoke('read', null, undefined, { signal: controller.signal }), { code: 'cancelled' })
})

test('cancellation stops secret collection before the next key', async (t) => {
  const { store } = await setup(t)
  await declare(store, 'read', { kind: 'tool', handler: 'read', secrets: ['FIRST', 'SECOND'] })
  const controller = new AbortController()
  const host = runtime(store, { secret: (_approval, name, signal) => {
    assert.equal(signal, controller.signal)
    assert.equal(name, 'FIRST')
    controller.abort()
    return 'ignored'
  }, handlers: new Map([['read', () => assert.fail('cancelled handler received secrets')]]) })
  await assert.rejects(host.invoke('read', null, undefined, { signal: controller.signal }), { code: 'cancelled' })
})

test('cooperative handlers receive the caller signal', async (t) => {
  const { bridge, host } = await setup(t)
  const controller = new AbortController()
  await bridge.load('project', 'extension', () => ({ contributions: [tool('read', (_input, _secrets, _identity, signal) => {
    assert.equal(signal, controller.signal)
    return 'done'
  })] }))
  assert.equal(await host.invoke('read', null, undefined, { signal: controller.signal }), 'done')
})

test('cancellation stops remaining workflow steps', async (t) => {
  const { bridge, host } = await setup(t)
  const controller = new AbortController()
  await bridge.load('project', 'extension', () => ({ contributions: [
    tool('first', () => { controller.abort(); return 'ignored' }),
    tool('next', () => assert.fail('next step executed')),
    comp('sequence', { kind: 'workflow', steps: ['first', 'next'] }),
  ] }))
  await assert.rejects(host.invoke('sequence', null, undefined, { signal: controller.signal }), { code: 'cancelled' })
})

test('cancellation stops the remaining hooks for an event', async (t) => {
  const { bridge, host } = await setup(t)
  const controller = new AbortController()
  await bridge.load('project', 'extension', () => ({ contributions: [
    tool('first', () => { controller.abort(); return 'ignored' }),
    tool('next', () => assert.fail('next hook executed')),
    comp('a-hook', { kind: 'hook', event: 'save', steps: ['first'] }),
    comp('b-hook', { kind: 'hook', event: 'save', steps: ['next'] }),
  ] }))
  await assert.rejects(host.dispatch('save', null, { signal: controller.signal }), { code: 'cancelled' })
})

test('cancelled calls retain plugin resources until the handler settles', async (t) => {
  const { bridge, host } = await setup(t)
  const controller = new AbortController()
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  let disposed = false
  await bridge.load('project', 'extension', () => ({
    contributions: [tool('read', async () => { started.resolve(); await finish.promise; return 'late' })],
    dispose: () => { disposed = true },
  }))
  const call = host.invoke('read', null, undefined, { signal: controller.signal })
  await started.promise
  controller.abort()
  bridge.remove('project', 'extension')
  await Promise.resolve()
  assert.equal(disposed, false)
  finish.resolve()
  await assert.rejects(call, { code: 'cancelled' })
  await bridge.drain()
  assert.equal(disposed, true)
})

test('bridge close is idempotent and removes every active scope', async (t) => {
  const { bridge } = await setup(t)
  await bridge.load('global', 'first', () => ({ contributions: [skill('first')] }))
  await bridge.load('project', 'second', () => ({ contributions: [skill('second')] }))
  const closing = bridge.close()
  assert.equal(bridge.close(), closing)
  assert.deepEqual(bridge.list(), [])
  await closing
})

test('bridge close waits for ongoing calls and asynchronous disposal', async (t) => {
  const { bridge, host } = await setup(t)
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const disposal = Promise.withResolvers()
  let closed = false
  await bridge.load('project', 'extension', () => ({
    contributions: [tool('read', async () => { started.resolve(); await finish.promise; return 'done' })],
    dispose: () => disposal.promise,
  }))
  const call = host.invoke('read')
  await started.promise
  const close = bridge.close().then(() => { closed = true })
  await assert.rejects(host.invoke('read'), { code: 'not-found' })
  assert.equal(closed, false)
  finish.resolve()
  assert.equal(await call, 'done')
  assert.equal(closed, false)
  disposal.resolve()
  await close
  assert.equal(closed, true)
})

test('bridge close discards a generation prepared by a pending loader', async (t) => {
  const { bridge } = await setup(t)
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  let disposed = false
  const load = bridge.load('project', 'late', async () => {
    started.resolve()
    await finish.promise
    return { contributions: [skill('read')], dispose: () => { disposed = true } }
  })
  await started.promise
  const close = bridge.close()
  finish.resolve()
  await assert.rejects(load, /Bridge is closed/)
  await close
  assert.equal(disposed, true)
  assert.deepEqual(bridge.list(), [])
})

test('bridge close prevents a pending approval from starting a factory', async (t) => {
  const approval = Promise.withResolvers()
  const { bridge } = await setup(t, { authorizeLoad: () => approval.promise })
  const load = bridge.load('project', 'late', () => assert.fail('closed plugin factory ran'))
  const close = bridge.close()
  approval.resolve(true)
  await assert.rejects(load, /Bridge is closed/)
  await close
})

test('bridge close rejects new loads and reloads', async (t) => {
  const { bridge } = await setup(t)
  await bridge.close()
  await assert.rejects(bridge.load('project', 'late', () => ({ contributions: [] })), /Bridge is closed/)
  await assert.rejects(bridge.reload('project', 'late'), /Bridge is closed/)
})

test('bridge close emits removal notices for active plugins', async (t) => {
  const { bridge } = await setup(t)
  await bridge.load('project', 'first', () => ({ contributions: [] }))
  const seen = []
  bridge.subscribe(({ action, plugin }) => seen.push([action, plugin.id]))
  await bridge.close()
  assert.deepEqual(seen, [['remove', 'first']])
})

test('trusted file URLs can load module paths containing spaces and hashes', async (t) => {
  const { workspace, bridge, host } = await setup(t)
  const folder = join(workspace, 'plugins space')
  await mkdir(folder)
  const filename = join(folder, 'entry #one.mjs')
  await writeFile(filename, 'export default () => ({ contributions: [{ manifest: ' + JSON.stringify(manifest('read')) + ' }] })')
  await bridge.load('project', 'extension', modulePlugin(pathToFileURL(filename)))
  assert.deepEqual(await host.invoke('read'), { instructions: 'hello' })
})

test('module source helpers reject non-file URLs', async (t) => {
  assert.throws(() => modulePlugin(new URL('https://example.com/plugin.mjs')), /Expected a local file URL/)
})

test('module source helpers reject caller-supplied URL fragments', async (t) => {
  const { workspace } = await project(t)
  const url = pathToFileURL(join(workspace, 'entry.mjs'))
  url.hash = 'old'
  assert.throws(() => modulePlugin(url), /Expected a local file URL/)
})

test('module source helpers reject caller-supplied URL queries', async (t) => {
  const { workspace } = await project(t)
  const url = pathToFileURL(join(workspace, 'entry.mjs'))
  url.searchParams.set('revision', 'existing')
  assert.throws(() => modulePlugin(url), /Expected a local file URL/)
})

test('cancelled storage lookups do not report a misleading missing capability', async (t) => {
  const { store, host } = await setup(t)
  const controller = new AbortController()
  store.list = async () => { controller.abort(); return [] }
  await assert.rejects(host.invoke('missing', null, undefined, { signal: controller.signal }), { code: 'cancelled' })
})

test('module source helpers reject file URLs with remote hosts', () => {
  assert.throws(() => modulePlugin(new URL('file://server/share/plugin.mjs')), /Expected a local file URL/)
})
