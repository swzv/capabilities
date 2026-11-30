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
