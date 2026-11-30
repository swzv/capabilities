import { handleJsonRequest, jsonFailure, jsonRequestLimit, type JsonResponse } from './json-protocol.js'
import type { RunOptions, Runtime } from './runtime.js'

export async function* handleJsonLines(
  runtime: Runtime,
  chunks: AsyncIterable<Uint8Array>,
  options?: () => RunOptions,
): AsyncGenerator<JsonResponse> {
  const frame = Buffer.allocUnsafe(jsonRequestLimit)
  let length = 0
  let oversized = false
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

  async function response(): Promise<JsonResponse> {
    if (oversized) return jsonFailure('invalid-request')
    let text: string
    try {
      text = decoder.decode(frame.subarray(0, length))
    } catch {
      return jsonFailure('invalid-request')
    }
    return handleJsonRequest(runtime, text, options?.())
  }

  for await (const chunk of chunks) {
    const data = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    let start = 0
    while (start < data.length) {
      const newline = data.indexOf(10, start)
      const end = newline === -1 ? data.length : newline
      if (length + end - start > jsonRequestLimit) oversized = true
      if (!oversized && end > start) {
        data.copy(frame, length, start, end)
        length += end - start
      }
      if (newline === -1) break
      const reply = await response()
      length = 0
      oversized = false
      yield reply
      start = end + 1
    }
  }
  if (length || oversized) yield jsonFailure('invalid-request')
}
