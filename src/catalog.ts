import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { writeAtomic } from './atomic-file.js'
import { homepage, id, isDigest, manifestSizeLimit, record, version, type Manifest } from './manifest.js'
import { readManifestFile, Registry, registryFilename, release, type Release } from './store.js'

export type CatalogEntry = Pick<Manifest, 'id' | 'version' | 'kind' | 'description' | 'homepage'> & { digest: string }
export type CatalogIndex = { format: 1; name: string; releases: CatalogEntry[] }

const indexLimit = 1024 * 1024
const kinds = new Set<string>(['tool', 'skill', 'command', 'agent', 'workflow', 'hook'])

function parseIndex(source: string): CatalogIndex {
  let data: unknown
  try {
    data = JSON.parse(source)
  } catch {
    throw new Error('Invalid catalog JSON')
  }
  if (!record(data) || data.format !== 1 || typeof data.name !== 'string' || !data.name.trim()
    || data.name.length > 120 || !Array.isArray(data.releases)) throw new Error('Invalid catalog index')

  const entries = new Map<string, CatalogEntry>()
  for (const entry of data.releases) {
    if (!record(entry) || !id(entry.id) || !version(entry.version)
      || typeof entry.kind !== 'string' || !kinds.has(entry.kind)
      || typeof entry.description !== 'string' || !entry.description.trim()
      || (entry.homepage !== undefined && !homepage(entry.homepage))
      || !isDigest(entry.digest)) {
      throw new Error('Invalid catalog release')
    }
    const key = registryFilename(entry.id, entry.version)
    if (entries.has(key)) throw new Error('Duplicate catalog release')
    entries.set(key, { id: entry.id, version: entry.version, kind: entry.kind as Manifest['kind'],
      description: entry.description, digest: entry.digest, ...(entry.homepage ? { homepage: entry.homepage } : {}) })
  }
  return { format: 1, name: data.name, releases: [...entries.values()] }
}

async function fetchText(url: URL, limit: number): Promise<string> {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error('Catalog request failed with HTTP ' + response.status)
  }
  const reader = response.body.getReader()
  const bytes = []
  let total = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) throw new Error('Catalog response exceeds the byte limit')
      bytes.push(value)
    }
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(bytes, total))
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

export class Catalog {
  private readonly index: string | URL

  constructor(source: string) {
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(source)) {
      this.index = resolve(source)
      return
    }
    const url = new URL(source)
    const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
      || url.username || url.password || url.search || url.hash || url.pathname.endsWith('/')) {
      throw new Error('Expected a public HTTPS catalog index URL or an HTTP loopback URL')
    }
    this.index = url
  }

  async list(): Promise<CatalogIndex> {
    const text = typeof this.index === 'string'
      ? await readManifestFile(this.index, indexLimit)
      : await fetchText(this.index, indexLimit)
    return parseIndex(text)
  }

  async search(query: string): Promise<CatalogIndex> {
    const text = query.trim().toLowerCase()
    if (!text || text.length > 160) throw new Error('Expected a catalog search query of 1 to 160 characters')
    const terms = text.split(/\s+/)
    const index = await this.list()
    const releases = index.releases.filter(({ id, kind, description }) => {
      const listing = [id, kind, description].join(' ').toLowerCase()
      return terms.every((term) => listing.includes(term))
    })
    return { ...index, releases }
  }

  async get(name: string, pin: string): Promise<Release & { source: string }> {
    registryFilename(name, pin)
    const entry = (await this.list()).releases.find(({ id, version }) => id === name && version === pin)
    if (!entry) throw new Error('Release is absent from the catalog')
    return this.readRelease(entry)
  }

  async verify(): Promise<CatalogIndex> {
    const index = await this.list()
    for (const entry of index.releases) await this.readRelease(entry)
    return index
  }

  private async readRelease(entry: CatalogEntry): Promise<Release & { source: string }> {
    const { id: name, version: pin } = entry
    const filename = registryFilename(name, pin)
    const source = typeof this.index === 'string'
      ? await readManifestFile(join(dirname(this.index), filename))
      : await fetchText(new URL(filename, this.index), manifestSizeLimit)
    const actual = release(source)
    if (actual.digest !== entry.digest) throw new Error('Catalog release digest mismatch')
    const { manifest } = actual
    if (manifest.id !== name || manifest.version !== pin || manifest.kind !== entry.kind
      || manifest.description !== entry.description || manifest.homepage !== entry.homepage) {
      throw new Error('Catalog release metadata mismatch')
    }
    return { ...actual, source }
  }
}

export async function buildCatalog(directory: string, name: string): Promise<CatalogIndex> {
  const registry = new Registry(directory)
  const releases = (await registry.list()).map(({ manifest: { id, version, kind, description, homepage }, digest }) =>
    ({ id, version, kind, description, homepage, digest }))
  const text = JSON.stringify({ format: 1, name, releases }, null, 2) + '\n'
  if (Buffer.byteLength(text) > indexLimit) throw new Error('Catalog index exceeds the byte limit')
  const index = parseIndex(text)
  await mkdir(registry.path, { recursive: true })
  await writeAtomic(join(registry.path, 'catalog.json'), text, true)
  return index
}
