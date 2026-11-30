import type { Json } from './manifest.js'
import { mcpConnection, type McpConnection } from './mcp-transport.js'
import type { Handler } from './runtime.js'

export type { McpConnection, McpEndpoint } from './mcp-transport.js'

type Operation = { operation: 'tool' | 'prompt'; name: string } | { operation: 'resource'; uri: string }
export type McpBinding = McpConnection & Operation

function argumentsObject(input: Json): Record<string, Json> | undefined {
  if (input === null) return undefined
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('MCP arguments must be an object')
  return input
}

function protocolOutput(value: unknown): Json {
  const result = JSON.stringify(value)
  if (Buffer.byteLength(result, 'utf8') > 2 * 1024 * 1024) throw new Error('MCP result exceeds the output limit')
  return JSON.parse(result) as Json
}

function promptArguments(input: Json): Record<string, string> | undefined {
  const params = argumentsObject(input)
  if (!params) return
  const entries = Object.entries(params)
  if (!entries.every((entry): entry is [string, string] => typeof entry[1] === 'string')) {
    throw new Error('MCP prompt arguments must be strings')
  }
  return Object.fromEntries(entries)
}

export function mcpHandler(binding: McpBinding): Handler {
  const target = binding.operation === 'resource' ? binding.uri : binding.name
  if (!target.trim()) throw new Error('Expected a nonempty MCP target')
  const connect = mcpConnection(binding)
  if (binding.operation === 'resource') {
    return async (input, secrets) => {
      if (input !== null) throw new Error('An MCP resource takes no input')
      return connect(secrets, async (client, timeout) => protocolOutput(await client.readResource({ uri: target }, { timeout })))
    }
  }
  if (binding.operation === 'prompt') {
    return async (input, secrets) => {
      const params = promptArguments(input)
      return connect(secrets, async (client, timeout) => protocolOutput(await client.getPrompt({ name: target, arguments: params }, { timeout })))
    }
  }
  return async (input, secrets) => {
    const params = argumentsObject(input)
    return connect(secrets, async (client, timeout) => {
      const result = await client.callTool({ name: target, arguments: params }, { timeout })
      if (result.isError) throw new Error('MCP tool failed')
      return protocolOutput(result)
    })
  }
}
