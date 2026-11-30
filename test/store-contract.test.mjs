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
