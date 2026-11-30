import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { mcpHandler, workspaceHandlers } from '../dist/index.js'
import { declare, project, runtime, stdio } from '../test-support/contracts.mjs'

test('one workflow can read a file delegate transform write and call MCP', async (t) => {
  const { store, workspace } = await project(t)
  await writeFile(join(workspace, 'input.txt'), 'publishable content')
  await declare(store, 'read', { kind: 'tool', handler: 'read-file' })
  await declare(store, 'write', { kind: 'tool', handler: 'write-file' })
  await declare(store, 'editor', { kind: 'agent', handler: 'editor' })
  await declare(store, 'report', { kind: 'tool', handler: 'send-mcp' })
  await declare(store, 'pipeline', { kind: 'workflow', steps: [
    'read', { capability: 'editor', input: 'previous' }, { capability: 'write', input: 'previous' },
    { capability: 'report', input: 'previous' },
  ], result: 'last' })
  const handlers = workspaceHandlers({ root: workspace, authorize: (op, path) =>
    (op === 'read' && path === 'input.txt') || (op === 'write' && path === 'output.txt') })
  handlers.set('send-mcp', mcpHandler({
    endpoint: { ...stdio, args: [...stdio.args, '--modern'] }, operation: 'tool', name: 'echo', timeoutMs: 3000,
  }))
  const agents = new Map([['editor', ({ text }) => ({ path: 'output.txt', text: text.toUpperCase() })]])
  const approvals = []
  const host = runtime(store, { handlers, agents, authorize: ({ id }) => { approvals.push(id); return true } })
  const result = await host.invoke('pipeline', { path: 'input.txt' })
  assert.equal(await readFile(join(workspace, 'output.txt'), 'utf8'), 'PUBLISHABLE CONTENT')
  assert.deepEqual(JSON.parse(result.content[0].text), { path: 'output.txt', bytes: 19 })
  assert.deepEqual(approvals, ['pipeline', 'read', 'editor', 'write', 'report'])
})
