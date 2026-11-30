import { createHash, randomUUID } from 'node:crypto'
import { id, isScope, parseManifest, type Scope } from './manifest.js'
import type { Handler } from './runtime.js'
import type { CapabilityStore, Installed } from './store.js'

export type PluginIdentity = Readonly<{ id: string; scope: Scope; root: string; revision: string }>
export type PluginContribution = { manifest: string; handler?: Handler }
export type PluginGeneration = { contributions: readonly PluginContribution[]; dispose?: () => void | Promise<void> }
export type PluginLoader = (identity: PluginIdentity) => PluginGeneration | Promise<PluginGeneration>
export type BridgePolicy = {
  authorizeLoad: (identity: PluginIdentity) => boolean | Promise<boolean>
  onDisposeError?: (identity: PluginIdentity, error: unknown) => void | Promise<void>
  onChangeError?: (change: PluginChange, error: unknown) => void | Promise<void>
}
export type PluginChange = Readonly<{ action: 'load' | 'reload' | 'remove'; plugin: PluginIdentity }>
type ChangeListener = (change: PluginChange) => void | Promise<void>
export type LiveCapability = Installed & { plugin: PluginIdentity }

type Binding = LiveCapability & { handler?: Handler }
type ActivePlugin = {
  identity: PluginIdentity
  loader: PluginLoader
  bindings: Binding[]
  dispose?: PluginGeneration['dispose']
  leases: number
  retired: boolean
  complete?: () => void
}

export const acquireBridge = Symbol('acquire bridge snapshot')

export class AgentBridge {
  private readonly active = new Map<string, ActivePlugin>()
  private readonly updating = new Map<string, Promise<void>>()
  private readonly listeners = new Set<ChangeListener>()
  private readonly draining = new Set<Promise<void>>()
  private shutdown?: Promise<void>

  constructor(readonly store: CapabilityStore, private readonly policy: BridgePolicy) {}

  async load(scope: Scope, name: string, loader: PluginLoader): Promise<PluginIdentity> {
    return this.replace(scope, name, loader, false)
  }

  async reload(scope: Scope, name: string, loader?: PluginLoader): Promise<PluginIdentity> {
    return this.replace(scope, name, loader, true)
  }

  remove(scope: Scope, name: string): boolean {
    const key = pluginKey(scope, name)
    if (this.updating.has(key)) throw new Error('Plugin update in progress')
    const entry = this.active.get(key)
    if (!entry) return false
    this.active.delete(key)
    this.retire(entry)
    this.notify('remove', entry.identity)
    return true
  }

  list(scope?: Scope): LiveCapability[] {
    checkScope(scope)
    const capabilities: LiveCapability[] = []
    for (const plugin of this.active.values()) {
      if (scope !== undefined && plugin.identity.scope !== scope) continue
      for (const { handler: _handler, ...entry } of plugin.bindings) capabilities.push(structuredClone(entry))
    }
    return capabilities
  }

  listPlugins(scope?: Scope): PluginIdentity[] {
    checkScope(scope)
    return [...this.active.values()].map(({ identity }) => identity)
      .filter((identity) => scope === undefined || identity.scope === scope)
  }

  subscribe(listener: ChangeListener): () => void {
    const subscription: ChangeListener = (change) => listener(change)
    this.listeners.add(subscription)
    return () => { this.listeners.delete(subscription) }
  }

  async drain(): Promise<void> {
    await Promise.all(this.draining)
  }

  close(): Promise<void> {
    if (this.shutdown) return this.shutdown
    const pending = [...this.updating.values()]
    this.shutdown = Promise.all(pending).then(() => this.drain())
    for (const [key, plugin] of this.active) {
      this.active.delete(key)
      this.retire(plugin)
      this.notify('remove', plugin.identity)
    }
    return this.shutdown
  }

  [acquireBridge](scope?: Scope) {
    const plugins = [...this.active.values()].filter(({ identity }) => !scope || identity.scope === scope)
    for (const plugin of plugins) plugin.leases++
    const held = new Set(plugins)
    const release = (plugin: ActivePlugin) => {
      if (held.delete(plugin) && --plugin.leases === 0 && plugin.retired) this.dispose(plugin)
    }
    return {
      bindings: plugins.flatMap((plugin) => plugin.bindings),
      retain: (revisions: ReadonlySet<string>) => {
        for (const plugin of held) if (!revisions.has(plugin.identity.revision)) release(plugin)
      },
      release: () => { for (const plugin of held) release(plugin) },
    }
  }

  private async replace(scope: Scope, name: string, loader: PluginLoader | undefined, reload: boolean): Promise<PluginIdentity> {
    if (this.shutdown) throw new Error('Bridge is closed')
    const key = pluginKey(scope, name)
    if (this.updating.has(key)) throw new Error('Plugin update in progress')
    const prior = this.active.get(key)
    if (reload && !prior) throw new Error('Plugin is not loaded')
    if (!reload && prior) throw new Error('Plugin is already loaded')
    const load = loader ?? prior?.loader
    if (typeof load !== 'function') throw new Error('Expected a plugin loader')
    const root = scope === 'global' ? this.store.globalRoot : this.store.projectRoot
    const identity = Object.freeze({ id: name, revision: randomUUID(), scope, root })
    let finish!: () => void
    this.updating.set(key, new Promise<void>((resolve) => { finish = resolve }))
    try {
      if (await this.policy.authorizeLoad(identity) !== true) throw new Error('Plugin load denied')
      if (this.shutdown) throw new Error('Bridge is closed')
      const generation = await load(identity)
      const dispose = generation?.dispose
      if (dispose !== undefined && typeof dispose !== 'function') throw new Error('Expected a plugin disposal function')
      const next: ActivePlugin = {
        identity, loader: load, bindings: [], leases: 0, retired: false,
        dispose: dispose?.bind(generation),
      }
      try {
        if (this.shutdown) throw new Error('Bridge is closed')
        if (!Array.isArray(generation?.contributions)) throw new Error('Expected plugin contributions')
        const occupied = new Set<string>()
        for (const plugin of this.active.values()) {
          if (plugin === prior || plugin.identity.scope !== scope) continue
          for (const binding of plugin.bindings) occupied.add(binding.manifest.id)
        }
        for (const contribution of generation.contributions) {
          const binding = prepare(contribution, identity)
          if (occupied.has(binding.manifest.id)) throw new Error('Duplicate live capability: ' + binding.manifest.id)
          occupied.add(binding.manifest.id)
          next.bindings.push(binding)
        }
      } catch (error) {
        this.retire(next)
        throw error
      }
      this.active.set(key, next)
      if (prior) this.retire(prior)
      this.notify(reload ? 'reload' : 'load', identity)
      return identity
    } finally {
      this.updating.delete(key)
      finish()
    }
  }

  private retire(plugin: ActivePlugin): void {
    plugin.retired = true
    const promise = new Promise<void>((resolve) => {
      plugin.complete = () => {
        this.draining.delete(promise)
        resolve()
      }
    })
    this.draining.add(promise)
    if (!plugin.leases) this.dispose(plugin)
  }

  private notify(action: PluginChange['action'], plugin: PluginIdentity): void {
    const change = Object.freeze({ action, plugin })
    for (const listener of this.listeners) {
      void Promise.resolve().then(() => {
        if (this.listeners.has(listener)) return listener(change)
      }).catch((error: unknown) => {
        return this.policy.onChangeError?.(change, error)
      }).catch(() => undefined)
    }
  }

  private dispose(plugin: ActivePlugin): void {
    const dispose = plugin.dispose
    const complete = plugin.complete
    plugin.dispose = undefined
    plugin.complete = undefined
    if (!dispose) {
      complete?.()
      return
    }
    void Promise.resolve().then(dispose).catch((error: unknown) => {
      return this.policy.onDisposeError?.(plugin.identity, error)
    }).catch(() => undefined).finally(complete)
  }
}

function pluginKey(scope: Scope, name: string): string {
  if (!isScope(scope) || !id(name)) throw new Error('Expected a plugin scope and ID')
  return scope + ':' + name
}

function checkScope(scope?: Scope): void {
  if (scope !== undefined && !isScope(scope)) throw new Error('Unknown capability scope')
}

function prepare(contribution: PluginContribution, plugin: PluginIdentity): Binding {
  if (typeof contribution?.manifest !== 'string') throw new Error('Expected plugin manifest text')
  const manifest = parseManifest(contribution.manifest)
  const handler = contribution.handler
  if ('handler' in manifest ? typeof handler !== 'function' : handler !== undefined) {
    throw new Error('Plugin handler does not match capability: ' + manifest.id)
  }
  const digest = createHash('sha256').update('plugin\0' + plugin.revision + '\0').update(contribution.manifest).digest('hex')
  return { scope: plugin.scope, root: plugin.root, plugin, manifest, digest, handler }
}
