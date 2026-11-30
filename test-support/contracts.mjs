import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CapabilityStore, Registry, Runtime } from '../dist/index.js'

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
