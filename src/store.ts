import { createHash } from 'node:crypto'
import { constants, type Dirent } from 'node:fs'
import { lstat, mkdir, open, opendir, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { id, isDigest, isScope, manifestSizeLimit, parseManifest, version, type Manifest, type Scope } from './manifest.js'
import { writeAtomic } from './atomic-file.js'

export type Release = { manifest: Manifest; digest: string }
export type Installed = Release & { scope: Scope; root: string }
export type CapabilityStoreOptions = { globalRoot?: string; projectRoot?: string; readOnlyScopes?: readonly Scope[] }
const directoryEntryLimit = 4096
const catalogByteLimit = 8 * 1024 * 1024

function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

async function directory(path: string, create: boolean): Promise<boolean> {
  if (create) await mkdir(path, { recursive: true })
  const entry = await lstat(path).catch((error: unknown) => {
    if (!missing(error)) throw error
  })
  if (entry && !entry.isDirectory()) throw new Error(`Expected a real directory at ${path}`)
  return Boolean(entry)
}

export async function readManifestFile(path: string, limit = manifestSizeLimit): Promise<string> {
  const entry = await lstat(path)
  const invalid = () => new Error('Invalid capability file at ' + path)
  if (!entry.isFile() || entry.size > limit) throw invalid()
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const opened = await file.stat()
    if (!opened.isFile() || opened.size > limit) throw invalid()
    const buffer = Buffer.allocUnsafe(limit + 1)
    let offset = 0
    while (offset <= limit) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset)
      if (!bytesRead) return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, offset))
      offset += bytesRead
    }
    throw invalid()
  } finally {
    await file.close()
  }
}

export function release(source: string): Release {
  return { manifest: parseManifest(source), digest: createHash('sha256').update(source, 'utf8').digest('hex') }
}

export function registryFilename(name: string, pin: string): string {
  if (!id(name) || !version(pin)) throw new Error('Expected a capability ID and exact version')
  return `cap-${name}@${pin}.json`
}

function versionOrder(value: string): string {
  return value.split('.').map((part) => part.padStart(9, '0')).join('')
}

async function readDirectory(path: string): Promise<Dirent[]> {
  const entries: Dirent[] = []
  const handle = await opendir(path)
  for await (const entry of handle) {
    if (entries.length >= directoryEntryLimit) throw new Error('Capability directory exceeds entry limit')
    entries.push(entry)
  }
  return entries
}

async function filenames(path: string): Promise<string[]> {
  return await directory(path, false) ? (await readDirectory(path)).map(({ name }) => name).sort() : []
}

export class Registry {
  readonly path: string

  constructor(path: string) {
    this.path = resolve(path)
  }

  async add(source: string): Promise<Release> {
    const entry = release(source)
    await directory(this.path, true)
    await writeAtomic(join(this.path, registryFilename(entry.manifest.id, entry.manifest.version)), source, false)
    return entry
  }

  async get(name: string, pin: string): Promise<Release & { source: string }> {
    const filename = registryFilename(name, pin)
    if (!await directory(this.path, false)) throw new Error('Registry does not exist')
    const source = await readManifestFile(join(this.path, filename))
    const entry = release(source)
    if (entry.manifest.id !== name || entry.manifest.version !== pin) throw new Error('Registry release identity mismatch')
    return { ...entry, source }
  }

  async list(): Promise<Release[]> {
    const entries: Release[] = []
    let total = 0
    for (const filename of await filenames(this.path)) {
      const match = /^cap-([a-z][a-z0-9-]*)@([0-9.]+)\.json$/.exec(filename)
      if (!match || !id(match[1]) || !version(match[2])) continue
      const { manifest, digest, source } = await this.get(match[1], match[2])
      total += Buffer.byteLength(source, 'utf8')
      if (total > catalogByteLimit) throw new Error('Capability registry exceeds aggregate byte limit')
      entries.push({ manifest, digest })
    }
    return entries
  }
}

export class CapabilityStore {
  readonly globalRoot: string
  readonly projectRoot: string
  private readonly readOnlyScopes: Set<Scope>

  constructor({ globalRoot = homedir(), projectRoot = process.cwd(), readOnlyScopes = [] }: CapabilityStoreOptions = {}) {
    if (!readOnlyScopes.every(isScope)) throw new Error('Unknown read-only capability scope')
    this.globalRoot = resolve(globalRoot)
    this.projectRoot = resolve(projectRoot)
    this.readOnlyScopes = new Set(readOnlyScopes)
  }

  private checkWritable(scope: Scope): void {
    if (!isScope(scope)) throw new Error('Unknown capability scope')
    if (this.readOnlyScopes.has(scope)) throw new Error('Capability scope is read-only')
  }

  private root(scope: Scope): string {
    if (scope === 'global') return this.globalRoot
    if (scope === 'project') return this.projectRoot
    throw new Error('Unknown capability scope')
  }

  private async location(scope: Scope, create: boolean): Promise<string | undefined> {
    const path = join(this.root(scope), '.capabilities')
    if (!await directory(path, create)) return
    const locks = join(path, scope)
    if (await directory(locks, create)) return locks
  }

  async create(scope: Scope, source: string): Promise<Installed> {
    this.checkWritable(scope)
    return this.save(scope, source, false)
  }

  async install(scope: Scope, registry: Pick<Registry, 'get'>, name: string, pin: string, digest: string): Promise<Installed> {
    this.checkWritable(scope)
    if (!isDigest(digest)) {
      throw new Error('Registry release digest mismatch: expected lowercase SHA-256')
    }
    const entry = await registry.get(name, pin)
    const verified = release(entry.source)
    if (verified.manifest.id !== name || verified.manifest.version !== pin) throw new Error('Registry release identity mismatch')
    if (verified.digest !== digest) throw new Error('Registry release digest mismatch')
    return this.save(scope, entry.source, true, verified)
  }

  async remove(scope: Scope, name: string): Promise<boolean> {
    this.checkWritable(scope)
    if (!id(name)) throw new Error('Expected a capability ID')
    const path = await this.location(scope, false)
    if (!path) return false
    return unlink(join(path, `cap-${name}.lock`)).then(() => true, (error: unknown) => {
      if (!missing(error)) throw error
      return false
    })
  }

  private async save(scope: Scope, source: string, replace: boolean, entry = release(source)): Promise<Installed> {
    const path = await this.location(scope, true)
    if (!path) throw new Error('Capability store is unavailable')
    await writeAtomic(join(path, `cap-${entry.manifest.id}.lock`), `${entry.digest}\n${source}`, replace)
    return { ...entry, scope, root: this.root(scope) }
  }

  async list(scope: Scope): Promise<Installed[]> {
    const path = await this.location(scope, false)
    if (!path) return []
    const entries: Installed[] = []
    let total = 0
    for (const filename of await filenames(path)) {
      const match = /^cap-([a-z][a-z0-9-]*)\.lock$/.exec(filename)
      if (!match || !id(match[1])) continue
      const locked = await readManifestFile(join(path, filename), manifestSizeLimit + 65).catch((error: unknown) => {
        if (!missing(error)) throw error
      })
      if (locked === undefined) continue
      total += Buffer.byteLength(locked, 'utf8')
      if (total > catalogByteLimit) throw new Error('Capability store exceeds aggregate byte limit')
      const entry = release(locked.slice(65))
      if (locked[64] !== '\n' || locked.slice(0, 64) !== entry.digest || entry.manifest.id !== match[1]) {
        throw new Error(`Capability lock mismatch for ${match[1]}`)
      }
      entries.push({ ...entry, scope, root: this.root(scope) })
    }
    return entries.sort((left, right) => left.manifest.id < right.manifest.id ? -1 : 1)
  }

  async reshape(registry: Registry): Promise<Release[]> {
    const [global, project, releases, markers] = await Promise.all([
      this.list('global'), this.list('project'), registry.list(), readDirectory(this.projectRoot),
    ])
    const installed = new Set([...global, ...project].map(({ manifest }) => manifest.id))
    const names = new Set(markers.filter((entry) => entry.isFile() || entry.isDirectory()).map((entry) => entry.name))
    const suggestions = new Map<string, Release>()
    for (const entry of releases) {
      const { id, markers } = entry.manifest
      if (installed.has(id) || !markers?.some((marker) => names.has(marker))) continue
      const prior = suggestions.get(id)
      if (!prior || versionOrder(entry.manifest.version) > versionOrder(prior.manifest.version)) suggestions.set(id, entry)
    }
    return [...suggestions.values()]
  }
}
