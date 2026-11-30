# Integrate a host

Register adapters in trusted host code. Portable manifests refer to handler names. The host supplies the workspace root, delegated agents, MCP server configuration, and authorization policy.

## Workspace files

```ts
import { CapabilityStore, Runtime, workspaceHandlers } from 'tink-capabilities'

const projectRoot = process.cwd()
const handlers = workspaceHandlers({
  root: projectRoot,
  authorize: (operation, path) =>
    path.startsWith('docs/') && (operation === 'read' || operation === 'write'),
})

const runtime = new Runtime(new CapabilityStore({ projectRoot }), {
  authorize: confirmCapabilityWithUser,
  handlers,
})
```

Declare a `tool` with `handler: "read-file"` or `handler: "write-file"`. Reads accept `{ path }` and return `{ path, text }`. Writes accept `{ path, text, overwrite? }` and return `{ path, bytes }`. Paths are workspace-relative, use forward slashes, and point to UTF-8 files. Parent directories must already exist. Reads and writes default to a 256 KiB limit. Overwriting requires both `write` and `replace` authorization.

The adapter rejects linked files and directories, path aliases, Git and capability control directories, and `.env` files and variants. Its checks apply to requests made through the adapter. Use a sandboxed host when other processes can concurrently change the workspace or run untrusted executable code.

## Subagents

For an `agent` manifest with `handler: "reviewer"`, register a callback in `Host.agents`. It receives JSON input, scoped secrets, and the approved invocation identity. The callback owns model selection, its context, and its tool policy.

```ts
const agents = new Map([
  ['reviewer', (input, _secrets, invocation) => reviewInSubagent(input, invocation)],
])

const runtime = new Runtime(store, { authorize: confirmCapabilityWithUser, handlers, agents })
```

Existing hosts that register an agent handler in `Host.handlers` can continue to use it. If both maps contain the same name, an agent uses `Host.agents` and a tool uses `Host.handlers`.

## MCP connectors

Bind individual MCP tools, resources, or prompts to a capability handler. Use `mcpCatalogHandler` to expose only the host-allowlisted entries from a server's catalog. The connector accepts a trusted stdio executable or a Streamable HTTP endpoint. HTTP outside loopback requires HTTPS, and redirects are rejected.

```ts
import { mcpHandler } from 'tink-capabilities'

handlers.set('project-summary', mcpHandler({
  endpoint: { transport: 'http', url: 'https://mcp.example.org/mcp' },
  operation: 'tool',
  name: 'summarize',
}))
```

A `tool` manifest with `handler: "project-summary"` can invoke that fixed operation. Tools take a JSON object or `null`, prompts take string arguments in a JSON object or `null`, and resources and catalog handlers take `null`. Local connectors accept `{ transport: "stdio", command, args, cwd, env }`. Remote connectors can set `bearerSecret` to a name declared in the manifest and supplied by the scoped secret provider. Secret-backed invocations expose a success acknowledgement or a generic failure. Host adapter callbacks must keep credentials out of logs and model inputs.

The connector uses the official client for protocol negotiation and lifecycle management. [MCP TypeScript client documentation](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/get-started/first-client.md)
