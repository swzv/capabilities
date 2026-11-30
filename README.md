# Tink Capabilities

Portable manifests, a local registry, and a TypeScript runtime for agent skills, tools, commands, callable agents, workflows, and hooks. This package runs independently of Tink. See [the format and behavior specification](SPEC.md) for writing an adapter in another language.

[Host adapter guide](ADAPTERS.md) covers workspace reads and writes, subagents, and MCP connectors.

## Quick start

Requires Node.js 22.18 or later. From this repository, run `npm ci` and `npm run build`. The examples use `node dist/cli.js`. A package installation also exposes the `tink-capabilities` command.

To try the quick start, save this example as `review.json` in the root of this repository. From a different project, invoke the CLI by its absolute path or use the installed `tink-capabilities` command.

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
node dist/cli.js registry add ./registry review.json
node dist/cli.js reshape suggest ./registry
node dist/cli.js reshape install ./registry review 1.0.0 YOUR_SHA256
node dist/cli.js run project review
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

For secret-bearing capabilities, implement the host's `secret(request, name)` callback. It can call `readDotEnvSecret(trustedPath, name)` for an agent-specific `.env` file selected by the host. Keep that file outside files exposed to the model or its file tools, and keep the callback's values out of model context. A secret-bearing handler receives the requested values through its second argument. Its model-facing result is a success acknowledgement or a generic failure.

Run `npm test` for the registry, runtime, and CLI checks.
