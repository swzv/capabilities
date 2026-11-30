# Tink Capabilities

Tink Capabilities is an in-process bridge for agent skills, tools, commands, callable agents, workflows, and hooks. A host can load, replace, and remove external plugins while its agent keeps running. The package also provides portable manifests and a local registry.

[Host integration guide](ADAPTERS.md) covers live registration, plugin loaders, and skill reloads. [Manifest specification](SPEC.md)

[Capability Catalog](CATALOG.md) explains how to publish your own catalog on GitHub and install releases from any catalog you choose.

[JSON shell interface](JSON.md) describes how shell-based agents can discover and invoke capabilities.

[Install the CLI](INSTALL.md) or [connect Codex, Claude Code, and other agents](INTEGRATIONS.md).

## Quick start

Requires Node.js 22.18 or later. The package exposes the `capable` command. To use it from this checkout, run `npm ci`, `npm run build`, and `npm link`.

To try the quick start, save this example as `review.json` in your project directory.

```json
{
  "format": 1,
  "id": "review",
  "version": "1.0.0",
  "kind": "skill",
  "description": "Review a JavaScript project's changes",
  "markers": ["package.json"],
  "instructions": "Review the changed files and report actionable issues with file references."
}
```

```sh
capable registry add ./registry review.json
capable reshape suggest ./registry
capable reshape install ./registry review 1.0.0 YOUR_SHA256
capable run project review
```

Use the digest returned by `registry add` or `reshape suggest`. `setup list`, `setup install`, and `setup create` manage the global scope. Use `reshape create <manifest.json>` to add a new capability directly to the current project, including a manifest written by an agent and reviewed by the user. Use `reshape list` to review installed project manifests. The CLI asks for terminal approval on `run` and `dispatch`.

Use `setup remove ID` or `reshape remove ID` to remove an installation from one scope. Use `--input payload.json` to pass JSON to `run` or `dispatch`.

## Integrate an agent

```ts
import { CapabilityStore, Runtime, type Invocation } from 'tink-capabilities'

const store = new CapabilityStore({ projectRoot: process.cwd() })
const runtime = new Runtime(store, {
  authorize: async (request: Invocation) => confirmWithUser(request),
  handlers: new Map([
    ['echo', (input) => input],
  ]),
})

const instructions = await runtime.invoke('review', null, 'project')
```

Implement `confirmWithUser` in your adapter. If you remember a user's approval, keep it in trusted host storage and match the request's root, scope, ID, digest, handler, and requested secret names. Call `runtime.dispatch(event, data)` when your host emits a configured event. The CLI can run declarative skills and compositions. Register implementations for `tool` and `agent` in your host adapter.

For secret-bearing capabilities, implement the host's `secret(request, name)` callback. A secret-bearing handler receives the requested values through its second argument. Its model-facing result is a success acknowledgement or a generic failure.

Run `npm test` for the registry, runtime, and CLI checks.
