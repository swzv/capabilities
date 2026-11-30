import { acquireBridge, type AgentBridge, type LiveCapability, type PluginIdentity } from './bridge.js'
import { id, isScope, type Json, type Scope } from './manifest.js'
import { CapabilityStore, type Installed } from './store.js'

export type Invocation = Readonly<{
  id: string
  version: string
  digest: string
  kind: Installed['manifest']['kind']
  scope: Scope
  root: string
  handler?: string
  secrets: readonly string[]
  plugin?: PluginIdentity
}>

export type RunOptions = { signal?: AbortSignal }
export type Handler = (input: Json, secrets: Readonly<Record<string, string>>, invocation: Invocation, signal?: AbortSignal) => Json | Promise<Json>
export type Host = {
  authorize: (invocation: Invocation, signal?: AbortSignal) => boolean | Promise<boolean>
  handlers?: ReadonlyMap<string, Handler>
  agents?: ReadonlyMap<string, Handler>
  bridge?: AgentBridge
  secret?: (invocation: Invocation, name: string, signal?: AbortSignal) => string | undefined | Promise<string | undefined>
}

type Execution = (input: Json, signal?: AbortSignal) => Promise<Json>
type Binding = Installed & { plugin?: PluginIdentity; handler?: Handler }
type Catalog = Map<string, Binding>
type RetainPlugins = (revisions: ReadonlySet<string>) => void
export type DiscoveredCapability = Installed | LiveCapability

function checkScope(scope?: Scope): void {
  if (scope !== undefined && !isScope(scope)) throw new Error('Unknown capability scope')
}

function resolveRoot(name: string, scope: Scope | undefined, global: Catalog, project: Catalog): Binding {
  const entry = (scope === 'global' ? undefined : project.get(name))
    ?? (scope === 'project' ? undefined : global.get(name))
  if (!entry) throw new RuntimeError('not-found', `Capability is not installed: ${name}`)
  if (entry.manifest.kind === 'hook') throw new Error('Dispatch the hook event to run a hook')
  return entry
}

function eventRoots(event: string, global: Catalog, project: Catalog): Binding[] {
  return [global, project].flatMap((catalog) => [...catalog.keys()].sort()
    .map((key) => catalog.get(key)!)
    .filter(({ manifest }) => manifest.kind === 'hook' && manifest.event === event))
}

export class RuntimeError extends Error {
  constructor(readonly code: 'denied' | 'not-found' | 'cancelled', message: string) {
    super(message)
  }
}

function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new RuntimeError('cancelled', 'Capability operation cancelled')
}

export class Runtime {
  private readonly authorize: Host['authorize']
  private readonly handlers: Map<string, Handler>
  private readonly agents: Map<string, Handler>
  private readonly secret: Host['secret']
  private readonly bridge: Host['bridge']

  constructor(private readonly store: CapabilityStore, host: Host) {
    this.authorize = host.authorize
    this.handlers = new Map(host.handlers)
    this.agents = new Map(host.agents)
    this.secret = host.secret
    if (host.bridge && host.bridge.store !== store) throw new Error('Bridge and runtime must share the same store')
    this.bridge = host.bridge
  }

  async list(scope?: Scope): Promise<DiscoveredCapability[]> {
    checkScope(scope)
    return this.withCatalog(async (global, project) => {
      const entries = scope === 'global' ? global : scope === 'project' ? project : new Map([...global, ...project])
      return [...entries.keys()].sort().map((name) => {
        const { handler: _handler, plugin, ...entry } = entries.get(name)!
        return structuredClone(plugin ? { ...entry, plugin } : entry)
      })
    }, scope)
  }

  async plan(name: string, scope?: Scope): Promise<Invocation[]> {
    if (!id(name)) throw new Error('Invalid capability ID')
    checkScope(scope)
    return this.withCatalog(async (global, project) =>
      this.prepare([resolveRoot(name, scope, global, project)], global, project).approvals,
    scope === 'global' ? scope : undefined)
  }

  async planDispatch(event: string): Promise<Invocation[]> {
    if (!id(event)) throw new Error('Invalid hook event')
    return this.withCatalog(async (global, project) =>
      this.prepare(eventRoots(event, global, project), global, project).approvals)
  }

  async invoke(name: string, input: Json = null, scope?: Scope, { signal }: RunOptions = {}): Promise<Json> {
    if (!id(name)) throw new Error('Invalid capability ID')
    checkScope(scope)
    checkCancelled(signal)
    const payload = structuredClone(input)
    return this.withCatalog(async (global, project, retain) => {
      checkCancelled(signal)
      const entry = resolveRoot(name, scope, global, project)
      return (await this.execute([entry], payload, global, project, retain, signal))[0]
    }, scope === 'global' ? scope : undefined)
  }

  async dispatch(event: string, input: Json = null, { signal }: RunOptions = {}): Promise<Json[]> {
    if (!id(event)) throw new Error('Invalid hook event')
    checkCancelled(signal)
    const payload = structuredClone(input)
    return this.withCatalog(async (global, project, retain) => {
      return this.execute(eventRoots(event, global, project), payload, global, project, retain, signal)
    })
  }

  private async withCatalog<Result>(
    run: (global: Catalog, project: Catalog, retain?: RetainPlugins) => Promise<Result>,
    scope?: Scope,
  ): Promise<Result> {
    const snapshot = this.bridge?.[acquireBridge](scope)
    try {
      const [global, project] = await Promise.all([
        scope === 'project' ? [] : this.store.list('global'),
        scope === 'global' ? [] : this.store.list('project'),
      ])
      const byId = (entries: Installed[]): Catalog => new Map(entries.map((entry) => [entry.manifest.id, entry]))
      const catalogs = { global: byId(global), project: byId(project) }
      for (const entry of snapshot?.bindings ?? []) catalogs[entry.scope].set(entry.manifest.id, entry)
      return await run(catalogs.global, catalogs.project, snapshot?.retain)
    } finally {
      snapshot?.release()
    }
  }

  private prepare(roots: Binding[], global: Catalog, project: Catalog): { steps: Execution[]; approvals: Invocation[] } {
    const approvals = new Map<string, Invocation>()
    const active = new Set<string>()
    let occurrences = 0

    const prepare = (entry: Binding): Execution => {
      if (++occurrences > 256) throw new Error('Capability plan exceeds 256 invocations')
      const { manifest, scope, root, digest } = entry
      const key = `${scope}:${manifest.id}`
      if (active.has(key)) throw new Error(`Capability cycle at ${key}`)
      const handler = 'handler' in manifest ? manifest.handler : undefined
      const approval = Object.freeze({
        id: manifest.id, version: manifest.version, digest, kind: manifest.kind, scope, root, handler, plugin: entry.plugin,
        secrets: Object.freeze('secrets' in manifest ? [...new Set(manifest.secrets)] : []),
      })
      approvals.set(key, approval)

      if (manifest.kind === 'skill') {
        return async () => ({ instructions: manifest.instructions })
      }
      if ('handler' in manifest) {
        const call = entry.handler ?? (manifest.kind === 'agent'
          ? this.agents.get(manifest.handler) ?? this.handlers.get(manifest.handler)
          : this.handlers.get(manifest.handler))
        if (!call) throw new Error(`Missing host handler: ${manifest.handler}`)
        if (approval.secrets.length && !this.secret) throw new Error(`Secret provider unavailable for ${key}`)
        return (value, signal) => this.callHandler(call, approval, value, signal)
      }

      active.add(key)
      const steps = manifest.steps.map((reference) => {
        const name = typeof reference === 'string' ? reference : reference.capability
        const input = typeof reference === 'string' ? 'original' : reference.input ?? 'original'
        const step = (scope === 'project' ? project.get(name) : undefined) ?? global.get(name)
        if (!step || step.manifest.kind === 'hook') throw new Error(`Invalid step ${name} in ${key}`)
        return { run: prepare(step), input }
      })
      active.delete(key)
      return async (value, signal) => {
        const outputs: Json[] = []
        for (const { run, input } of steps) {
          const data = input === 'original' ? value : input === 'previous' ? outputs.at(-1) ?? null : null
          checkCancelled(signal)
          outputs.push(await run(data, signal))
        }
        return manifest.result === 'last' ? outputs[outputs.length - 1] : outputs
      }
    }

    return { steps: roots.map(prepare), approvals: [...approvals.values()] }
  }

  private async execute(
    roots: Binding[], input: Json, global: Catalog, project: Catalog, retain?: RetainPlugins, signal?: AbortSignal,
  ): Promise<Json[]> {
    checkCancelled(signal)
    const { steps, approvals } = this.prepare(roots, global, project)
    retain?.(new Set(approvals.flatMap(({ plugin }) => plugin ? [plugin.revision] : [])))
    for (const approval of approvals) {
      let allowed: boolean
      try {
        allowed = await this.authorize(approval, signal)
      } finally {
        checkCancelled(signal)
      }
      if (allowed !== true) {
        throw new RuntimeError('denied', `Capability denied: ${approval.scope}:${approval.id}`)
      }
    }
    const outputs: Json[] = []
    for (const step of steps) {
      checkCancelled(signal)
      outputs.push(await step(input, signal))
    }
    checkCancelled(signal)
    return outputs
  }

  private async callHandler(call: Handler, approval: Invocation, input: Json, signal?: AbortSignal): Promise<Json> {
    const secrets: Record<string, string> = Object.create(null)
    try {
      for (const name of approval.secrets) {
        checkCancelled(signal)
        const value = await this.secret?.(approval, name, signal)
        if (typeof value !== 'string') throw new Error('Secret unavailable')
        secrets[name] = value
      }
      checkCancelled(signal)
      const result = await call(structuredClone(input), Object.freeze(secrets), approval, signal)
      checkCancelled(signal)
      return approval.secrets.length ? { ok: true } : result
    } catch (error) {
      checkCancelled(signal)
      if (!approval.secrets.length) throw error
      throw new Error(`Secret-backed handler failed: ${approval.id}`)
    }
  }
}
