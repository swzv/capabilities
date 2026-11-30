import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handleJsonRequest } from '../dist/index.js'

const text = (op, params = {}) => JSON.stringify({ version: 1, op, ...params })
const noRuntime = new Proxy({}, { get: () => assert.fail('invalid request reached runtime') })

test('wire rejects missing protocol version', async () => {
  const reply = await handleJsonRequest(noRuntime, "{\"op\":\"list\"}")
  assert.equal(reply.error.code, 'invalid-request')
})
