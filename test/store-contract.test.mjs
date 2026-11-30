import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { manifest, project } from '../test-support/contracts.mjs'

test('scoped removal leaves the other installation intact', async (t) => {
  const { store } = await project(t)
  await store.create('global', manifest('review'))
  await store.create('project', manifest('review'))
  assert.equal(await store.remove('project', 'review'), true)
  assert.equal((await store.list('global'))[0].manifest.id, 'review')
  assert.deepEqual(await store.list('project'), [])
})

test('removing a missing capability avoids creating scope directories', async (t) => {
  const { store, workspace } = await project(t)
  assert.equal(await store.remove('project', 'absent'), false)
  assert.deepEqual(await readdir(workspace), [])
})

test('registry discovery cannot install a mismatched release identity', async (t) => {
  const { registry } = await project(t)
  await registry.add(manifest('review'))
  const path = join(registry.path, 'cap-review@1.0.0.json')
  await writeFile(path, manifest('other'))
  await assert.rejects(registry.get('review', '1.0.0'), /release identity mismatch/)
})

test('pin replacement records only the newly selected version', async (t) => {
  const { registry, store } = await project(t)
  for (const version of ['1.0.0', '2.0.0']) {
    const release = await registry.add(manifest('review', { version }))
    await store.install('project', registry, 'review', version, release.digest)
  }
  assert.deepEqual((await store.list('project')).map(({ manifest }) => manifest.version), ['2.0.0'])
})

test('installing a registry release preserves its exact manifest bytes', async (t) => {
  const { registry, store, workspace } = await project(t)
  const source = JSON.stringify(JSON.parse(manifest('review')), null, 2) + '\r\n'
  const { digest } = await registry.add(source)
  await store.install('project', registry, 'review', '1.0.0', digest)
  const lock = await readFile(join(workspace, '.capabilities', 'project', 'cap-review.lock'), 'utf8')
  assert.equal(lock, digest + '\n' + source)
})

test('concurrent scope creation cannot overwrite the winning manifest', async (t) => {
  const { store } = await project(t)
  const creations = await Promise.allSettled(['one', 'two'].map((instructions) => store.create('project', manifest('review', { instructions }))))
  assert.equal(creations.filter(({ status }) => status === 'fulfilled').length, 1)
  assert.equal(creations.find(({ status }) => status === 'rejected').reason.code, 'EEXIST')
  assert.equal((await store.list('project'))[0].digest, creations.find(({ status }) => status === 'fulfilled').value.digest)
})

test('registry reshaping respects an existing global installation', async (t) => {
  const { registry, store, workspace } = await project(t)
  await store.create('global', manifest('review'))
  await registry.add(manifest('review', { version: '2.0.0', markers: ['package.json'] }))
  await writeFile(join(workspace, 'package.json'), '{}')
  assert.deepEqual(await store.reshape(registry), [])
})

test('CLI setup creates and removes global installations', async (t) => {
  const { runCli, workspace } = await project(t)
  await writeFile(join(workspace, 'cap.json'), manifest('review'))
  const created = runCli('setup', 'create', 'cap.json')
  assert.equal(created.status, 0, created.stderr)
  assert.equal(JSON.parse(created.stdout).scope, 'global')
  assert.deepEqual(JSON.parse(runCli('reshape', 'list').stdout), [])
  assert.deepEqual(JSON.parse(runCli('setup', 'remove', 'review').stdout), { removed: true })
})

test('CLI input errors do not print payload excerpts', async (t) => {
  const { runCli, workspace } = await project(t)
  await writeFile(join(workspace, 'input.json'), 'SECRET_VALUE=private')
  const result = runCli('run', 'project', 'review', '--input', 'input.json')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Invalid invocation input JSON/)
  assert.doesNotMatch(result.stderr, /SECRET_VALUE|private/)
})
