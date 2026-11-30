# Tink Capabilities format 1

A capability is a UTF-8 JSON object of at most 256 KiB. A release is identified by its `id`, `version`, and SHA-256 digest of the manifest bytes. A change to those bytes, including formatting, changes the digest. Implementations reject unknown properties and invalid field types.

## Manifest

All manifests require `format` (the number `1`), `id`, `version`, `kind`, and a nonblank `description`. IDs, handler names, event names, and step names match `[a-z][a-z0-9-]{0,62}`. Versions contain three decimal components of one to nine digits each, with no leading zeroes except `0`.

| `kind` | Additional fields | Behavior |
| --- | --- | --- |
| `skill` | Nonblank `instructions` string | Returns `{ "instructions": "…" }` to the requesting host |
| `tool` | `handler` name, optional `secrets` array | Calls a trusted host tool with JSON input |
| `agent` | `handler` name, optional `secrets` array | Calls a trusted host agent with JSON input |
| `command` | Nonempty `steps` array, optional `result` | Runs capabilities in order |
| `workflow` | Nonempty `steps` array, optional `result` | Runs capabilities in order |
| `hook` | `event` name, nonempty `steps` array, optional `result` | Runs on explicit dispatch of that event |

`secrets` contains names matching `[A-Z_][A-Z0-9_]{0,63}`. A manifest can declare names only. Optional `markers` lists project-root file or directory names, using up to 128 ASCII letters, digits, underscores, hyphens, or periods. Names cannot start with `..` or end with `.`. The project scan matches any listed marker by exact name, ignores symlink entries, and suggests the highest matching version per ID that has no installation in either scope.

An optional `homepage` links to a publisher's documentation using an HTTPS URL without embedded credentials.

## Registry and installation

A filesystem registry stores `cap-<id>@<version>.json` releases. The registry refuses to replace an existing release. Installers check that the manifest identity matches the filename and that the digest matches the requested digest. The caller selects a trusted registry and digest. A digest establishes content identity, with publisher trust supplied separately by the caller.

Each scope has one installed version per ID. A lock file named `cap-<id>.lock` contains the lowercase hex SHA-256 digest, a newline, then the exact manifest bytes. The global store is `.capabilities/global` under the user home. The project store is `.capabilities/project` under the chosen project root. Creating a capability requires an unused ID in the target scope. Installing a release can replace the existing lock for that ID. Removal affects only the selected scope and ID. Discovery exposes the scope, version, digest, and manifest.

## Execution and authorization

Runtime discovery loads only the explicitly selected scope. Explicit global plans and invocations load the global scope alone. Project and mixed plans can still resolve allowed global dependencies.

Local catalog and store discovery accept up to 4,096 entries in a directory and up to 8 MiB of manifest or lock data per catalog or store. The response encoder enforces its byte cap while encoding each value.

The host chooses the project root. An unscoped invocation resolves a project installation first. A global command, workflow, or hook can reference only global steps. Project steps resolve project first, then global. Dispatch runs matching global hooks before matching project hooks, in ascending ID order within each scope. Hooks are invoked only through dispatch and cannot be nested as steps.

A composition step is either a capability ID or an object with `capability` and an optional `input`. Input defaults to `original`, which passes the composition's input. The `previous` selector passes the previous step's output or `null` for the first step. The `none` selector passes `null`. The composition returns every ordered step output by default or with `result: "all"`. Use `result: "last"` to return the final step's output directly.

An execution plan must reject unresolved steps, cycles, unregistered handlers, and plans larger than 256 invocations. Before running any step or reading any secret, the runtime asks the host to authorize every distinct capability in the plan. The approval identity includes the resolved root, scope, ID, version, digest, kind, and any handler and requested secret names. A denial aborts the entire plan before execution. A runtime error stops subsequent steps. Filesystem or remote effects already performed by a handler are its responsibility.

Only host-registered handlers run executable code. The host must keep its authorization policy and secret sources outside untrusted project control. It resolves secrets for the exact approved capability identity and passes only the requested values to the trusted handler through a separate argument. For a secret-bearing handler the runtime returns `{ "ok": true }` on success and a generic error on failure, discarding handler return values and errors. Host handlers and providers run with host privileges. They must keep secrets out of logs, prompts, and other output channels and enforce any access limits on their own side effects.

## Live registrations

A host may register a group of manifests and executable bindings as a plugin. Within one scope, active plugin IDs and contributed capability IDs must be unique. Live contributions take precedence over stored manifests with the same ID and scope. If a live registration is removed, stored manifests remain eligible for lookup.

Activation requires host authorization before the loader runs. Validate a complete generation before publishing its bindings. Reload atomically swaps the generation and leaves the prior one active on failure. Removal clears the live bindings from future lookups. Each invocation or dispatch uses one bridge snapshot throughout its execution plan. Retired generations release their resources after all calls using them complete.

During planning, reserve the plugin generations that may be referenced by the snapshot. Once the plan resolves, keep reservations for its actual dependencies until invocation completes. A host can await the cleanup of already-retired generations without stopping an active host.

Effective discovery uses the same live, stored, and scope precedence as invocation. It exposes copies of declaration metadata and release identities. Executable bindings stay in the host runtime.

Bind approval of live capabilities to the active plugin revision. In the TypeScript implementation, the approval digest hashes UTF-8 bytes consisting of `plugin`, a zero byte, a generated revision UUID, a zero byte, and the exact manifest text. This digest is an invocation identity. Stored release digests remain hashes of manifest bytes alone.
