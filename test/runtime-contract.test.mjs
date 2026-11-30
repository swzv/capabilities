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
