import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CapabilityStore, Registry, Runtime } from '../dist/index.js'
import { respond } from './mcp-fixture.mjs'

export function manifest(id, options = {}) {
  return JSON.stringify({ format: 1, id, version: '1.0.0', description: 'fixture', kind: 'skill', instructions: 'hello', ...options })
}

export function declaration(id, fields) {
  return manifest(id, { instructions: undefined, ...fields })
}

export async function project(t) {
  const root = await mkdtemp(join(tmpdir(), 'tink-contracts-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  const workspace = join(root, 'workspace')
  await Promise.all([mkdir(home), mkdir(workspace)])
  const store = new CapabilityStore({ globalRoot: home, projectRoot: workspace })
  const registry = new Registry(join(root, 'registry'))
  const runCli = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../dist/cli.js', import.meta.url)), ...args], {
    cwd: workspace, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home },
  })
  return { root, home, workspace, store, registry, runCli }
}

export async function declare(store, id, fields, scope = 'project') {
  return store.create(scope, declaration(id, fields))
}

export function runtime(store, host = {}) {
  return new Runtime(store, { authorize: () => true, ...host })
}

export const invocation = Object.freeze({ id: 'test', version: '1.0.0', kind: 'tool', scope: 'project', root: 'fixture', digest: 'fixture', secrets: [] })
export const stdio = { transport: 'stdio', command: process.execPath, args: [fileURLToPath(new URL('./mcp-fixture.mjs', import.meta.url)), '--stdio'] }

export async function http(t, handler) {
  const server = createServer(async (request, response) => {
    if (handler?.(request, response)) return
    if (request.method !== 'POST') {
      response.writeHead(405).end()
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const reply = respond(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    if (!reply) response.writeHead(202).end()
    else response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  return { transport: 'http', url: `http://127.0.0.1:${server.address().port}/mcp` }
}
