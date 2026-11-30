# JSON shell interface

Pipe one UTF-8 JSON object to `capable json` and close stdin. The command writes one response line to stdout. It exits with status 0 for success or 1 for an error. Any shell client can use the protocol.

```powershell
'{"version":1,"op":"list"}' | capable json
```

| Operation | Request fields beyond `version: 1` and `op` | Result |
| --- | --- | --- |
| `info` | None | Supported operations and byte limits |
| `list` | Optional `scope` | Effective capability metadata and digests |
| `plan` | Capability `id`, optional `scope` | Distinct approval identities for a capability and its steps |
| `plan-event` | Hook `event` | Distinct approval identities for matching hooks and their steps |
| `invoke` | Capability `id`, optional `scope`, optional `input` | Capability result |
| `dispatch` | Hook `event`, optional `input` | Ordered matching hook results |

The valid scopes are `project` and `global`. When scope is omitted, project capabilities take precedence. Inputs default to `null`. Requests are capped at 256 KiB and results at 1 MiB. Use the response's stable error code for programmatic handling.

```json
{"version":1,"ok":true,"result":[]}
```

```json
{"version":1,"ok":false,"error":{"code":"denied","message":"Capability approval required."}}
```

## Grant shell access

Discovery is available by default. To authorize invocation, supply an approval file selected by the person or application launching the CLI. Use the scope, ID, and exact digest from `list`.

```json
{
  "version": 1,
  "grants": [
    {"scope": "project", "id": "review", "digest": "COPY_THE_SHA256_FROM_LIST"}
  ]
}
```

```powershell
'{"version":1,"op":"invoke","id":"review","scope":"project"}' |
  capable json --approvals C:/trusted/approvals.json
```

A composition needs a grant for the root and every resolved step. Replacing a manifest changes its digest and requires a new grant. Keep the approval file and the arguments that select it under the launcher's control. A shell client with the same filesystem permissions as the launcher can edit files that the launcher can edit, so use OS permissions or a sandbox when the client is untrusted.

Use `plan` or `plan-event` to see the exact set of grants before authorizing an execution. Planning resolves the same dependencies as execution. It requires registered handlers for executable steps and never calls approval callbacks, secrets providers, or handlers.

## Keep a shell session open

Run `capable json --lines` and write one JSON request followed by LF per frame. CRLF also works. The response to each request appears on its own line, in order. A malformed or oversized frame returns an error and the reader resumes at the next line. An incomplete final frame returns an error. The command exits with status 1 if any frame failed.

The optional `--timeout-ms` flag accepts 1 to 120000 milliseconds and gives each request a fresh cooperative deadline. A handler can finish synchronously or observe its cancellation signal. The runtime waits for running handlers to settle before releasing their plugin resources. [Framing and cancellation research](docs/research/shell-framing-and-cancellation.md)

## Use the same protocol in a running host

Call `handleJsonRequest(runtime, requestText, { signal })` or iterate `handleJsonLines(runtime, byteChunks, requestOptions)` to pass shell requests into an existing runtime. Both use that runtime's authorization policy and live plugin catalog. For a host with external tools or callable agents, register those handlers in the host and route shell requests to it through your transport.
