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
