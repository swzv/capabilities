import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Catalog, buildCatalog } from '../dist/index.js'
import { manifest, project, runtime } from '../test-support/contracts.mjs'

const filename = 'cap-review@1.0.0.json'

async function hosted(t, content) {
  const requests = []
  const server = createServer((request, response) => {
    requests.push(request.url)
    const route = content.get(request.url)
    if (typeof route === 'function') return route(response)
    if (route === undefined) return response.writeHead(404).end()
    response.end(route)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  return { address: 'http://127.0.0.1:' + server.address().port, requests }
}

test('catalog build and install work through the CLI', async (t) => {
  const { registry, workspace, runCli } = await project(t)
  const homepage = 'https://example.com/project'
  const { digest } = await registry.add(manifest('review', { homepage }))
  const built = runCli('catalog', 'build', registry.path, 'My Catalog')
  assert.equal(built.status, 0, built.stderr)
  const source = join(registry.path, 'catalog.json')
  const listed = runCli('catalog', 'list', source)
  assert.equal(listed.status, 0, listed.stderr)
  assert.deepEqual(JSON.parse(listed.stdout), JSON.parse(built.stdout))
  assert.equal(JSON.parse(listed.stdout).releases[0].homepage, homepage)
  const installed = runCli('catalog', 'install', 'project', source, 'review', '1.0.0', digest)
  assert.equal(installed.status, 0, installed.stderr)
  assert.equal(JSON.parse(installed.stdout).root, workspace)
})

test('hosted catalogs browse without fetching manifests and install by digest', async (t) => {
  const { store, registry } = await project(t)
  const source = manifest('review')
  const { digest } = await registry.add(source)
  const index = await buildCatalog(registry.path, 'Hosted')
  const { address, requests } = await hosted(t, new Map([
    ['/repo/catalog/catalog.json', JSON.stringify(index)],
    ['/repo/catalog/' + filename, source],
  ]))
  const catalog = new Catalog(address + '/repo/catalog/catalog.json')
  assert.deepEqual(await catalog.list(), index)
  assert.deepEqual(requests, ['/repo/catalog/catalog.json'])
  await store.install('global', catalog, 'review', '1.0.0', digest)
  assert.deepEqual(await runtime(store).invoke('review'), { instructions: 'hello' })
  assert.deepEqual(requests.slice(1), ['/repo/catalog/catalog.json', '/repo/catalog/' + filename])
})

test('changing catalog and manifest together cannot replace a caller pin', async (t) => {
  const { store, registry } = await project(t)
  const original = await store.create('project', manifest('review', { instructions: 'approved' }))
  await registry.add(manifest('review', { instructions: 'other' }))
  await buildCatalog(registry.path, 'Other')
  const catalog = new Catalog(join(registry.path, 'catalog.json'))
  await assert.rejects(store.install('project', catalog, 'review', '1.0.0', original.digest), /Registry release digest mismatch/)
  assert.equal((await store.list('project'))[0].digest, original.digest)
})

test('catalog rejects manifest changes and misleading index metadata', async (t) => {
  const { registry } = await project(t)
  const source = manifest('review')
  await registry.add(source)
  const index = await buildCatalog(registry.path, 'Hosted')
  const path = join(registry.path, 'catalog.json')
  const catalog = new Catalog(path)
  await writeFile(join(registry.path, filename), source + ' ')
  await assert.rejects(catalog.get('review', '1.0.0'), /Catalog release digest mismatch/)
  await writeFile(join(registry.path, filename), source)
  index.releases[0].description = 'Different description'
  await writeFile(path, JSON.stringify(index))
  await assert.rejects(catalog.get('review', '1.0.0'), /Catalog release metadata mismatch/)
})

test('duplicate releases leave catalog selection unambiguous', async (t) => {
  const { registry } = await project(t)
  await registry.add(manifest('review'))
  const index = await buildCatalog(registry.path, 'Duplicates')
  index.releases.push(index.releases[0])
  const path = join(registry.path, 'catalog.json')
  await writeFile(path, JSON.stringify(index))
  await assert.rejects(new Catalog(path).list(), /Duplicate catalog release/)
})

test('hosted catalogs refuse redirects and oversized index bodies', async (t) => {
  const { address, requests } = await hosted(t, new Map([
    ['/catalog.json', (response) => response.writeHead(302, { Location: '/other.json' }).end()],
    ['/large.json', Buffer.alloc(1024 * 1024 + 1, 32)],
  ]))
  await assert.rejects(new Catalog(address + '/catalog.json').list(), /fetch failed/)
  assert.deepEqual(requests, ['/catalog.json'])
  await assert.rejects(new Catalog(address + '/large.json').list(), /exceeds the byte limit/)
})

test('catalog hosting requires a public HTTPS or loopback URL', () => {
  assert.throws(() => new Catalog('http://example.com/catalog.json'), /HTTPS catalog index/)
  assert.throws(() => new Catalog('https://name:password@example.com/catalog.json'), /HTTPS catalog index/)
})

test('the shipped starter catalog installs using its published pin', async (t) => {
  const { store } = await project(t)
  const path = fileURLToPath(new URL('../examples/catalog/catalog.json', import.meta.url))
  const catalog = new Catalog(path)
  const [entry] = (await catalog.list()).releases
  const actual = await store.install('project', catalog, entry.id, entry.version, entry.digest)
  assert.equal(actual.manifest.kind, 'skill')
  assert.match(await readFile(path, 'utf8'), /Starter Capability Catalog/)
})
