import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { Catalog, buildCatalog } from '../dist/index.js'
import { manifest, project } from '../test-support/contracts.mjs'

const releaseName = (id, version = '1.0.0') => 'cap-' + id + '@' + version + '.json'

async function setup(t, entries = ['review']) {
  const fixture = await project(t)
  for (const id of entries) await fixture.registry.add(manifest(id))
  const index = await buildCatalog(fixture.registry.path, 'Verified')
  const source = join(fixture.registry.path, 'catalog.json')
  return { ...fixture, index, source, catalog: new Catalog(source) }
}

async function serve(t, entries) {
  const requests = []
  const server = createServer((request, response) => {
    requests.push(request.url)
    const value = entries.get(request.url)
    if (typeof value === 'function') return value(response)
    if (value === undefined) return response.writeHead(404).end()
    response.end(value)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }))
  return { url: 'http://127.0.0.1:' + server.address().port + '/catalog.json', requests }
}

test('verify accepts an empty catalog without creating install scopes', async (t) => {
  const { catalog, store } = await setup(t, [])
  assert.deepEqual((await catalog.verify()).releases, [])
  assert.deepEqual(await store.list('project'), [])
})

test('verify returns catalog metadata without changing installed capabilities', async (t) => {
  const { store, catalog, index } = await setup(t)
  const installed = await store.create('project', manifest('keep'))
  assert.deepEqual(await catalog.verify(), index)
  assert.deepEqual(await store.list('project'), [installed])
})

test('verify validates every version of a capability', async (t) => {
  const { registry, source } = await setup(t)
  await registry.add(manifest('review', { version: '2.0.0' }))
  const rebuilt = await buildCatalog(registry.path, 'Versions')
  assert.deepEqual((await new Catalog(source).verify()).releases, rebuilt.releases)
  assert.equal(rebuilt.releases.length, 2)
})

test('verify checks a later release even if the first one is valid', async (t) => {
  const { registry, catalog } = await setup(t, ['first', 'last'])
  await writeFile(join(registry.path, releaseName('last')), manifest('last') + ' ')
  await assert.rejects(catalog.verify(), /Catalog release digest mismatch/)
})

test('verify fails when a referenced local release is missing', async (t) => {
  const { source, index } = await setup(t)
  index.releases[0].id = 'missing'
  await writeFile(source, JSON.stringify(index))
  await assert.rejects(new Catalog(source).verify(), { code: 'ENOENT' })
})

test('verify checks declared publisher homepage against the manifest', async (t) => {
  const { catalog, index, source } = await setup(t)
  index.releases[0].homepage = 'https://example.com/other'
  await writeFile(source, JSON.stringify(index))
  await assert.rejects(catalog.verify(), /Catalog release metadata mismatch/)
})

test('verify reads one hosted index for its entire release pass', async (t) => {
  const { index } = await setup(t, ['first', 'last'])
  const routes = new Map([['/catalog.json', JSON.stringify(index)]])
  for (const id of ['first', 'last']) routes.set('/' + releaseName(id), manifest(id))
  const { url, requests } = await serve(t, routes)
  assert.deepEqual(await new Catalog(url).verify(), index)
  assert.deepEqual(requests, ['/catalog.json', '/' + releaseName('first'), '/' + releaseName('last')])
})

test('verify reports missing hosted release assets', async (t) => {
  const { index } = await setup(t)
  const { url } = await serve(t, new Map([['/catalog.json', JSON.stringify(index)]]))
  await assert.rejects(new Catalog(url).verify(), /HTTP 404/)
})

test('verify refuses hosted release redirects', async (t) => {
  const { index } = await setup(t)
  const { url, requests } = await serve(t, new Map([
    ['/catalog.json', JSON.stringify(index)],
    ['/' + releaseName('review'), (response) => response.writeHead(302, { Location: '/other.json' }).end()],
    ['/other.json', manifest('review')],
  ]))
  await assert.rejects(new Catalog(url).verify(), /fetch failed/)
  assert.deepEqual(requests, ['/catalog.json', '/' + releaseName('review')])
})

test('verify enforces release response byte limits', async (t) => {
  const { index } = await setup(t)
  const { url } = await serve(t, new Map([
    ['/catalog.json', JSON.stringify(index)],
    ['/' + releaseName('review'), Buffer.alloc(256 * 1024 + 1, 32)],
  ]))
  await assert.rejects(new Catalog(url).verify(), /exceeds the byte limit/)
})

test('verify validates UTF8 release content before parsing or installing', async (t) => {
  const { index } = await setup(t)
  const { url } = await serve(t, new Map([
    ['/catalog.json', JSON.stringify(index)],
    ['/' + releaseName('review'), Buffer.from([255, 254])],
  ]))
  await assert.rejects(new Catalog(url).verify(), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' })
})

test('shell catalog verify reports the versioned catalog with no install', async (t) => {
  const { runCli, store, source, index } = await setup(t)
  const result = runCli('catalog', 'verify', source)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), index)
  assert.deepEqual(await store.list('project'), [])
})

test('shell catalog verify leaves the source index bytes untouched', async (t) => {
  const { runCli, source } = await setup(t)
  const before = await readFile(source, 'utf8')
  const result = runCli('catalog', 'verify', source)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(await readFile(source, 'utf8'), before)
})
