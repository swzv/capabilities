import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseEnv } from 'node:util'
import { fileURLToPath } from 'node:url'
import { CapabilityStore, Registry, Runtime, parseManifest } from '../dist/index.js'

function manifest(id, fields) {
  return JSON.stringify({ format: 1, id, version: '1.0.0', description: id, ...fields })
}

function skill(id, instructions, fields) {
  return manifest(id, { kind: 'skill', instructions, ...fields })
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'tink-capabilities-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const globalRoot = join(root, 'home')
  const projectRoot = join(root, 'project')
  await mkdir(globalRoot)
  await mkdir(projectRoot)
  return { root, globalRoot, projectRoot, store: new CapabilityStore({ globalRoot, projectRoot }), registry: new Registry(join(root, 'registry')) }
}

test('manifests reject invalid identifiers, embedded secret values, and path markers', () => {
  assert.throws(() => parseManifest('TOKEN=private-value'), { message: 'Invalid manifest JSON' })
  assert.throws(() => parseManifest(skill('../escaped', 'instructions')))
  assert.throws(() => parseManifest(skill('line-break\n', 'instructions')))
  assert.throws(() => parseManifest(skill('review', 'instructions', { markers: ['../package.json'] })))
  assert.throws(() => parseManifest(manifest('upload', { kind: 'tool', handler: 'send', secrets: { TOKEN: 'value' } })))
})

test('registry releases are immutable and reshape suggests the highest matching uninstalled version', async (t) => {
  const { store, registry, projectRoot } = await fixture(t)
  const source = skill('review', 'review changes', { markers: ['package.json'], version: '1.2.0' })
  const later = await registry.add(skill('review', 'updated instructions', { markers: ['package.json'], version: '1.10.0' }))
  await registry.add(source)
  await registry.add(skill('lint', 'lint', { markers: ['Cargo.toml'] }))
  await assert.rejects(registry.add(source), { code: 'EEXIST' })
  assert.deepEqual(await store.reshape(registry), [])
  await writeFile(join(projectRoot, 'package.json'), '{}')
  assert.deepEqual(await store.reshape(registry), [later])
  await assert.rejects(store.install('project', registry, 'review', '1.10.0', 'wrong'), /digest mismatch/)
  await store.install('project', registry, 'review', '1.10.0', later.digest)
  assert.deepEqual(await store.reshape(registry), [])
  assert.equal((await store.list('project'))[0].manifest.version, '1.10.0')
  const lock = join(projectRoot, '.capabilities', 'project', 'cap-review.lock')
  await writeFile(lock, (await readFile(lock, 'utf8')).replace('updated instructions', 'changed instructions'))
  await assert.rejects(store.list('project'), /lock mismatch/)
})

test('scopes control resolution and hooks run only on dispatch', async (t) => {
  const { store } = await fixture(t)
  await store.create('global', skill('review', 'global'))
  await store.create('project', skill('review', 'project'))
  await store.create('global', manifest('check', { kind: 'command', steps: ['review'] }))
  await store.create('project', manifest('on-save', { kind: 'hook', event: 'save', steps: ['review', 'check'] }))
  const runtime = new Runtime(store, { authorize: () => true })
  assert.deepEqual(await runtime.invoke('review'), { instructions: 'project' })
  assert.deepEqual(await runtime.invoke('check'), [{ instructions: 'global' }])
  await assert.rejects(runtime.invoke('on-save'), /Dispatch/)
  assert.deepEqual(await runtime.dispatch('save'), [[{ instructions: 'project' }, [{ instructions: 'global' }]]])
  assert.deepEqual(await runtime.dispatch('other'), [])
})

test('workflow preflight applies approvals to every step before calling any handler', async (t) => {
  const { store } = await fixture(t)
  await store.create('project', manifest('run', { kind: 'workflow', steps: ['first', 'last'] }))
  await store.create('project', manifest('first', { kind: 'tool', handler: 'first' }))
  const last = await store.create('project', manifest('last', { kind: 'agent', handler: 'last', secrets: ['TOKEN'] }))
  const calls = []
  const runtime = new Runtime(store, {
    authorize: ({ id, digest, root }) => {
      if (id !== 'last') return true
      assert.equal(digest, last.digest)
      assert.equal(root, last.root)
      return false
    },
    handlers: new Map([['first', () => calls.push('first')], ['last', () => calls.push('last')]]),
    secret: () => calls.push('secret'),
  })
  await assert.rejects(runtime.invoke('run'), /denied: project:last/)
  assert.deepEqual(calls, [])
  await store.create('project', manifest('cycle', { kind: 'workflow', steps: ['cycle'] }))
  await assert.rejects(runtime.invoke('cycle'), /Capability cycle/)
})

test('secret handler results, input mutations, and errors stay out of runtime output', async (t) => {
  const { store, root } = await fixture(t)
  const dotenv = join(root, 'agent.env')
  await writeFile(dotenv, 'TOKEN=secret-value\nOTHER=unrequested\n')
  await store.create('project', manifest('combined', { kind: 'workflow', steps: ['secret-tool', 'echo'] }))
  await store.create('project', manifest('secret-tool', { kind: 'tool', handler: 'secret-tool', secrets: ['TOKEN'] }))
  await store.create('project', manifest('echo', { kind: 'tool', handler: 'echo' }))
  const runtime = new Runtime(store, {
    authorize: ({ id, scope }) => scope === 'project' && ['combined', 'secret-tool', 'echo'].includes(id),
    secret: async ({ id }, name) => {
      assert.equal(id, 'secret-tool')
      return parseEnv(await readFile(dotenv, 'utf8'))[name]
    },
    handlers: new Map([
      ['secret-tool', (input, secrets) => {
        assert.deepEqual(Object.keys(secrets), ['TOKEN'])
        assert.equal(secrets.TOKEN, 'secret-value')
        input.added = secrets.TOKEN
        if (input.fail) throw new Error(secrets.TOKEN)
        return { raw: secrets.TOKEN }
      }],
      ['echo', (input) => input],
    ]),
  })
  const input = { fail: false }
  assert.deepEqual(await runtime.invoke('combined', input), [{ ok: true }, { fail: false }])
  assert.deepEqual(input, { fail: false })
  await assert.rejects(runtime.invoke('combined', { fail: true }), { message: 'Secret-backed handler failed: secret-tool' })
})

test('CLI discovery, pinning and local creation work in a separate project', async (t) => {
  const { projectRoot, registry } = await fixture(t)
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url))
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: projectRoot, encoding: 'utf8' })
  const review = skill('review', 'review changes', { markers: ['package.json'] })
  await writeFile(join(projectRoot, 'review.json'), review)
  await writeFile(join(projectRoot, 'package.json'), '{}')
  const added = run('registry', 'add', registry.path, 'review.json')
  assert.equal(added.status, 0, added.stderr)
  const digest = JSON.parse(added.stdout).digest
  assert.equal(JSON.parse(run('reshape', 'suggest', registry.path).stdout)[0].digest, digest)
  const installed = run('reshape', 'install', registry.path, 'review', '1.0.0', digest)
  assert.equal(installed.status, 0, installed.stderr)
  await writeFile(join(projectRoot, 'local.json'), skill('local', 'local instructions'))
  const created = run('reshape', 'create', 'local.json')
  assert.equal(created.status, 0, created.stderr)
  assert.deepEqual(JSON.parse(run('reshape', 'list').stdout).map(({ manifest }) => manifest.id), ['local', 'review'])
  const denied = run('run', 'project', 'review')
  assert.equal(denied.status, 1)
  assert.match(denied.stderr, /interactive terminal/)
})
