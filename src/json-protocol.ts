import { id, record, type Json, type Scope } from './manifest.js'
import { RuntimeError, type Runtime } from './runtime.js'

export const jsonRequestLimit = 256 * 1024
const jsonResponseLimit = 1024 * 1024
type Request =
  | { op: 'list'; scope?: Scope }
  | { op: 'invoke'; id: string; scope?: Scope; input: Json }
  | { op: 'dispatch'; event: string; input: Json }

const messages = {
  'invalid-request': 'Expected a version 1 JSON request with valid fields.',
  'invalid-approvals': 'Expected a valid version 1 approval file.',
  'not-found': 'Capability not found.',
  denied: 'Capability approval required.',
  cancelled: 'Capability operation cancelled.',
  failed: 'Capability operation failed.',
} as const

export type JsonResponse =
  | { version: 1; ok: true; result: Json }
  | { version: 1; ok: false; error: { code: keyof typeof messages; message: string } }

export function jsonFailure(code: keyof typeof messages): JsonResponse {
  return { version: 1, ok: false, error: { code, message: messages[code] } }
}

export function fields(value: Record<string, unknown>, allowed: string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key))
}

function jsonValue(value: unknown, depth = 0, budget = { nodes: 131_072 }): value is Json {
  if (depth > 64 || --budget.nodes < 0) return false
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) {
    for (const item of value) if (!jsonValue(item, depth + 1, budget)) return false
    return true
  }
  if (!record(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== null && prototype !== Object.prototype) return false
  return Object.values(value).every((item) => jsonValue(item, depth + 1, budget))
}

function parse(source: string): Request | undefined {
  if (typeof source !== 'string' || Buffer.byteLength(source, 'utf8') > jsonRequestLimit) return
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    return
  }
  if (!record(value) || value.version !== 1) return
  const { op, scope } = value
  if (scope !== undefined && scope !== 'global' && scope !== 'project') return
  if (op === 'list' && fields(value, ['version', 'op', 'scope'])) return { op, scope }

  const input = value.input === undefined ? null : value.input
  if (!jsonValue(input)) return
  if (op === 'invoke' && id(value.id) && fields(value, ['version', 'op', 'scope', 'id', 'input'])) {
    return { op, id: value.id, scope, input }
  }
  if (op === 'dispatch' && id(value.event) && fields(value, ['version', 'op', 'event', 'input'])) {
    return { op, event: value.event, input }
  }
}

export async function handleJsonRequest(runtime: Runtime, source: string): Promise<JsonResponse> {
  const request = parse(source)
  if (!request) return jsonFailure('invalid-request')
  try {
    let result: Json
    switch (request.op) {
      case 'list':
        result = (await runtime.list(request.scope)).map(({ manifest, digest, scope, ...entry }) => ({
          id: manifest.id, version: manifest.version, kind: manifest.kind, description: manifest.description, digest, scope,
          ...(manifest.homepage ? { homepage: manifest.homepage } : {}),
          ...('plugin' in entry ? { plugin: { id: entry.plugin.id, revision: entry.plugin.revision } } : {}),
        }))
        break
      case 'invoke':
        result = await runtime.invoke(request.id, request.input, request.scope)
        break
      case 'dispatch':
        result = await runtime.dispatch(request.event, request.input)
        break
    }
    if (!jsonValue(result)) return jsonFailure('failed')
    const response = { version: 1, ok: true, result } as const
    const serialized = JSON.stringify(response)
    if (Buffer.byteLength(serialized, 'utf8') > jsonResponseLimit) return jsonFailure('failed')
    return JSON.parse(serialized) as JsonResponse
  } catch (error) {
    return jsonFailure(error instanceof RuntimeError ? error.code : 'failed')
  }
}
