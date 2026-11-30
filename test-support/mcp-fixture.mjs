import { createInterface } from 'node:readline'

export function respond({ id, method, params }) {
  if (id === undefined) return
  const envelope = { jsonrpc: '2.0', id }
  const results = {
    initialize: () => ({ protocolVersion: params.protocolVersion, capabilities: { tools: {}, prompts: {}, resources: {} }, serverInfo: { name: 'fixture', version: '1.0.0' } }),
    'tools/list': () => ({
      tools: (params?.cursor ? ['echo', 'hidden'] : ['other']).map((name) => ({ name, inputSchema: { type: 'object' } })),
      ...(params?.cursor ? {} : { nextCursor: 'second-page' }),
    }),
    'tools/call': () => ({ content: [{ type: 'text', text: JSON.stringify(params.arguments ?? {}) }], isError: params.name !== 'echo' }),
    'resources/list': () => ({ resources: [{ name: 'about', uri: 'fixture://about' }, { name: 'private', uri: 'fixture://private' }] }),
    'resources/read': () => ({ contents: [{ uri: params.uri, text: 'fixture resource' }] }),
    'prompts/list': () => ({ prompts: [{ name: 'welcome' }, { name: 'private' }] }),
    'prompts/get': () => ({ messages: [{ role: 'user', content: { type: 'text', text: `Hello, ${params.arguments?.name ?? 'reader'}` } }] }),
  }
  const result = results[method]?.()
  if (!result) return { ...envelope, error: { code: -32601, message: 'Unknown method' } }
  return { ...envelope, result }
}

if (process.argv.includes('--stdio')) {
  for await (const line of createInterface({ input: process.stdin })) {
    const reply = respond(JSON.parse(line))
    if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`)
  }
}
