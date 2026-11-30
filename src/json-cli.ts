import { fields, handleJsonRequest, jsonFailure, jsonRequestLimit, record, type JsonResponse } from './json-protocol.js'
import { id } from './manifest.js'
import { Runtime } from './runtime.js'
import { readManifestFile, type CapabilityStore } from './store.js'

function approvalKeys(source: string): Set<string> {
  const data: unknown = JSON.parse(source)
  if (!record(data) || data.version !== 1 || !fields(data, ['version', 'grants']) || !Array.isArray(data.grants)) {
    throw new Error('Invalid approval file')
  }
  const keys = new Set<string>()
  for (const entry of data.grants) {
    if (!record(entry) || !fields(entry, ['scope', 'id', 'digest'])
      || (entry.scope !== 'project' && entry.scope !== 'global') || !id(entry.id)
      || typeof entry.digest !== 'string' || !/^[0-9a-f]{64}$/.test(entry.digest)) {
      throw new Error('Invalid approval entry')
    }
    keys.add([entry.scope, entry.id, entry.digest].join(':'))
  }
  return keys
}

async function stdinRequest(): Promise<string> {
  const chunks: Buffer[] = []
  let count = 0
  for await (const chunk of process.stdin) {
    count += chunk.length
    if (count > jsonRequestLimit) throw new Error('Request exceeds byte limit')
    chunks.push(chunk)
  }
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, count))
}

export async function runJsonCli(store: CapabilityStore, args: string[]): Promise<JsonResponse> {
  let keys = new Set<string>()
  if (args.length) {
    if (args.length !== 2 || args[0] !== '--approvals') return jsonFailure('invalid-approvals')
    try {
      keys = approvalKeys(await readManifestFile(args[1]))
    } catch {
      return jsonFailure('invalid-approvals')
    }
  }

  let source: string
  try {
    source = await stdinRequest()
  } catch {
    return jsonFailure('invalid-request')
  }
  const runtime = new Runtime(store, { authorize: ({ scope, id, digest }) => keys.has([scope, id, digest].join(':')) })
  return handleJsonRequest(runtime, source)
}
