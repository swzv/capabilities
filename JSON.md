# JSON shell interface

Pipe one UTF-8 JSON object to `capable json` and close stdin. The command writes one response line to stdout. It exits with status 0 for success or 1 for an error. Any shell client can use the protocol.

```powershell
'{"version":1,"op":"list"}' | capable json
```

| Operation | Request fields beyond `version: 1` and `op` | Result |
| --- | --- | --- |
| `list` | Optional `scope` | Effective capability metadata and digests |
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

## Use the same protocol in a running host

Call `handleJsonRequest(runtime, requestText)` to pass a request into an existing runtime. It uses that runtime's authorization policy and live plugin catalog. For a host with external tools or callable agents, register those handlers in the host and route shell requests to it through your own transport.
