import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CapabilityStore, Catalog, buildCatalog } from '../dist/index.js'
import { encodeBoundedJson } from '../dist/bounded-json.js'
import { manifest, project, runtime } from '../test-support/contracts.mjs'
import { join } from 'node:path'

test('explicit global operations only consult the global capability store', async (t) => {
  const { store } = await project(t)
  const entry = await store.create('global', manifest('review'))
  const scopes = []
  const list = store.list.bind(store)
  store.list = (scope) => {
    scopes.push(scope)
    return list(scope)
  }
  const host = runtime(store)
  assert.equal((await host.list('global'))[0].digest, entry.digest)
  assert.equal((await host.plan('review', 'global'))[0].digest, entry.digest)
  assert.deepEqual(await host.invoke('review', null, 'global'), { instructions: 'hello' })
  assert.deepEqual(scopes, ['global', 'global', 'global'])
})

test('scoped project discovery only consults the project capability store', async (t) => {
  const { store } = await project(t)
  const scopes = []
  store.list = async (scope) => { scopes.push(scope); return [] }
  assert.deepEqual(await runtime(store).list('project'), [])
  assert.deepEqual(scopes, ['project'])
})

test('aggregate capability discovery applies a per-store byte budget', async (t) => {
  const { store } = await project(t)
  const article = 'Example capability instructions. '.repeat(7400)
  const number = 34
  for (let index = 0; index < number; index++) {
    await store.create('project', manifest('entry-' + index, { instructions: article }))
  }
  assert.equal((await store.list('project')).length, number)
  await store.create('project', manifest('last-entry', { instructions: article }))
  await assert.rejects(store.list('project'), /Capability store exceeds aggregate byte limit/)
})

test('wire encoding accounts for escaped characters and UTF8 before accepting a result', () => {
  const value = { text: '雪\n"', items: [0, null, true] }
  const expected = JSON.stringify(value)
  const length = Buffer.byteLength(expected)
  assert.equal(encodeBoundedJson(value, length), expected)
  assert.equal(encodeBoundedJson(value, length - 1), undefined)
})

test('wire encoding accepts data properties without evaluating getters', () => {
  let accessed = false
  const value = { get example() { accessed = true; return 'unused' } }
  assert.equal(encodeBoundedJson(value, 100), undefined)
  assert.equal(accessed, false)
})

test('read-only scopes still allow discovery and leave other scopes writable', async (t) => {
  const { store: writable, home, workspace } = await project(t)
  const installed = await writable.create('project', manifest('review'))
  const store = new CapabilityStore({ globalRoot: home, projectRoot: workspace, readOnlyScopes: ['project'] })
  assert.equal((await store.list('project'))[0].digest, installed.digest)
  await assert.rejects(store.create('project', manifest('another')), /read-only/)
  await assert.rejects(store.remove('project', 'review'), /read-only/)
  const registry = { get: () => assert.fail('read-only install fetched a release') }
  await assert.rejects(store.install('project', registry, 'review', '1.0.0', installed.digest), /read-only/)
  assert.equal((await store.create('global', manifest('another'))).scope, 'global')
})

test('catalog search returns matching metadata through the packaged CLI shape', async (t) => {
  const { registry, runCli } = await project(t)
  await registry.add(manifest('review', { description: 'Concrete review checklist' }))
  await registry.add(manifest('other', { description: 'General notes' }))
  await buildCatalog(registry.path, 'Search fixture')
  const path = join(registry.path, 'catalog.json')
  assert.deepEqual((await new Catalog(path).search(' CHECKLIST skill ')).releases.map(({ id }) => id), ['review'])
  const reply = runCli('catalog', 'search', path, 'review checklist')
  assert.equal(reply.status, 0, reply.stderr)
  assert.deepEqual(JSON.parse(reply.stdout).releases.map(({ id }) => id), ['review'])
})
