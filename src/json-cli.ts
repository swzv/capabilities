import { fields, handleJsonRequest, jsonFailure, jsonRequestLimit, type JsonResponse } from './json-protocol.js'
import { handleJsonLines } from './json-lines.js'
import { id, isDigest, record } from './manifest.js'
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
      || !isDigest(entry.digest)) {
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

export async function* runJsonCli(store: CapabilityStore, args: string[]): AsyncGenerator<JsonResponse> {
  let approvals: string | undefined
  let lines = false
  let timeout: number | undefined
  for (let index = 0; index < args.length; index++) {
    const flag = args[index]
    if (flag === '--lines' && !lines) lines = true
    else if (flag === '--approvals' && approvals === undefined && args[index + 1] && !args[index + 1].startsWith('--')) {
      approvals = args[++index]
    } else if (flag === '--timeout-ms' && timeout === undefined && /^[1-9][0-9]{0,5}$/.test(args[index + 1] ?? '')) {
      timeout = Number(args[++index])
      if (timeout <= 120_000) continue
      yield jsonFailure('invalid-request')
      return
    } else {
      yield jsonFailure(flag === '--approvals' ? 'invalid-approvals' : 'invalid-request')
      return
    }
  }
  let keys = new Set<string>()
  if (approvals !== undefined) {
    try {
      keys = approvalKeys(await readManifestFile(approvals))
    } catch {
      yield jsonFailure('invalid-approvals')
      return
    }
  }

  const runtime = new Runtime(store, { authorize: ({ scope, id, digest }) => keys.has([scope, id, digest].join(':')) })
  const options = () => timeout === undefined ? {} : { signal: AbortSignal.timeout(timeout) }
  if (lines) {
    yield* handleJsonLines(runtime, process.stdin, options)
    return
  }
  let source: string
  try {
    source = await stdinRequest()
  } catch {
    yield jsonFailure('invalid-request')
    return
  }
  yield await handleJsonRequest(runtime, source, options())
}
