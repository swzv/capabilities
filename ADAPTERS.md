# Embed the agent bridge

Create one `AgentBridge` and one `Runtime` for a host session. The bridge owns live registrations and the runtime uses them for invocations and event dispatch. The host owns plugin discovery, installation decisions, secrets, file tools, model adapters, and connector implementations.

```ts
import { AgentBridge, CapabilityStore, Runtime, manifestPlugin, modulePlugin } from '@swzv/capabilities'

const store = new CapabilityStore({ projectRoot: process.cwd() })
const bridge = new AgentBridge(store, { authorizeLoad: approvePluginLoad })
const runtime = new Runtime(store, { bridge, authorize: approveInvocation })

const unsubscribe = bridge.subscribe(async () => refreshAgentCatalog(await runtime.list()))

await bridge.load('project', 'editor-plugin', modulePlugin(editorEntry))
await runtime.invoke('edit-document', { document: 'draft' })
await bridge.reload('project', 'editor-plugin')
bridge.remove('project', 'editor-plugin')

await bridge.load('project', 'writing-skill', manifestPlugin(skillManifestPath))
unsubscribe()
```

`load` registers a host-selected factory. `reload` reruns that factory, or accepts a replacement loader. `remove` clears its active registration. A failed reload preserves the active generation. Calls already in progress finish with their original generation. A retired plugin can provide a `dispose` callback for its timers, listeners, or other resources.

Call `await bridge.drain()` after removal or reload to wait for generations already retired when the call begins, including asynchronous disposal. Invoke it from host lifecycle code outside the plugin handlers and disposal callbacks it is waiting for.

Call `await bridge.close()` to shut down the bridge. Active registrations disappear immediately. Pending plugin factories are prevented from publishing, and the promise waits for pending loads, leased handlers, and disposal. The runtime can still use stored declarations after closing the live bridge.

Use `runtime.plan(id, scope)` or `runtime.planDispatch(event)` to inspect the distinct approval identities without invoking code or consulting authorization. Invocation and dispatch accept run options with an optional `signal`. Authorization callbacks, secret providers, and handlers receive that same signal. A running handler keeps its generation leased until it settles.

Use `runtime.list()` for the effective catalog across stored and live capabilities. Pass a scope to inspect that scope separately. `bridge.list()` lists live contributions and `bridge.listPlugins()` lists active plugin identities, including plugins that contribute no capabilities.

## External plugin contract

A loader returns a generation containing an array of `{ manifest, handler? }` records and optional `dispose()`. `manifest` is the JSON text defined in [the specification](SPEC.md). A tool or callable agent contributes its handler function. Skills, commands, workflows, and hooks contribute declarative manifests. A hook runs when the host calls `runtime.dispatch(event, payload)`.

```js
export default function activate() {
  return {
    contributions: [{
      manifest: JSON.stringify({
        format: 1,
        id: 'edit-document',
        version: '1.0.0',
        kind: 'tool',
        description: 'Normalize whitespace in a document',
        handler: 'normalize-document',
      }),
      handler: ({ document }) => ({ document: document.trim() }),
    }],
  }
}
```

Only load trusted executable plugins. `authorizeLoad` runs before the factory or module import. The runtime separately authorizes each capability before execution. A replacement receives a fresh revision and approval digest, even when its manifest is unchanged. Secrets come through the host's scoped callback.

## Storage and host permissions

Hosts can opt into a read-only capability scope with `new CapabilityStore({ readOnlyScopes: ['project'] })`. Its store methods allow discovery and reject writes, installs, and removals for that scope. The bridge's live plugin registrations remain under host policy.

Keep the roots and ancestor directories stable when calling store methods across a filesystem trust boundary. Give a separate writer access only through a broker or OS isolation that can bind operations to an authorized directory. The in-process store respects the host's filesystem access.

## Node.js module reloads

`modulePlugin` loads a host-selected `.mjs` path or local file URL through a fresh entry URL each generation. For changes to relative dependencies, ship a self-contained bundle or reload with a loader pointed at a new version directory. Shared dependencies retain their Node module identity. Dispose releases plugin-owned resources, and Node retains its ESM cache. [Lifecycle research](docs/research/in-process-plugin-lifecycle.md)

`manifestPlugin(firstPath, ...otherPaths)` rereads the selected JSON manifests when the host requests a reload. The complete group is validated before it replaces the previous generation. Live registrations take precedence over stored manifests with the same ID and scope. Project scope otherwise resolves before global scope.
