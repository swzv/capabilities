import type { Json } from './manifest.js'
import { mcpConnection, type McpConnection } from './mcp-transport.js'
import type { Handler } from './runtime.js'

export type { McpConnection, McpEndpoint } from './mcp-transport.js'

type Operation = { operation: 'tool' | 'prompt'; name: string } | { operation: 'resource'; uri: string }
export type McpBinding = McpConnection & Operation
export type McpCatalog = McpConnection & {
  tools?: readonly string[]; resources?: readonly string[]; prompts?: readonly string[]
}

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

async function collect<Entry>(
  page: (cursor?: string) => Promise<{ entries: Entry[]; nextCursor?: string }>,
  accepts: (entry: Entry) => boolean,
): Promise<Entry[]> {
  const output: Entry[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const result = await page(cursor)
    output.push(...result.entries.filter(accepts))
    cursor = result.nextCursor
    if (cursor !== undefined && (seen.has(cursor) || seen.size >= 31)) throw new Error('Invalid MCP catalog pagination')
    if (cursor !== undefined) seen.add(cursor)
  } while (cursor !== undefined)
  return output
}

export function mcpCatalogHandler(config: McpCatalog): Handler {
  const tools = new Set(config.tools)
  const resources = new Set(config.resources)
  const prompts = new Set(config.prompts)
  const connect = mcpConnection(config)
  return async (input, secrets) => {
    if (input !== null) throw new Error('An MCP catalog takes no input')
    return connect(secrets, async (client, timeout) => {
      const toolEntries = tools.size ? await collect(async (cursor) => {
        const result = await client.listTools({ cursor }, { timeout })
        return { entries: result.tools, nextCursor: result.nextCursor }
      }, (entry) => tools.has(entry.name)) : []
      const resourceEntries = resources.size ? await collect(async (cursor) => {
        const result = await client.listResources({ cursor }, { timeout })
        return { entries: result.resources, nextCursor: result.nextCursor }
      }, (entry) => resources.has(entry.uri)) : []
      const promptEntries = prompts.size ? await collect(async (cursor) => {
        const result = await client.listPrompts({ cursor }, { timeout })
        return { entries: result.prompts, nextCursor: result.nextCursor }
      }, (entry) => prompts.has(entry.name)) : []
      return protocolOutput({ tools: toolEntries, resources: resourceEntries, prompts: promptEntries })
    })
  }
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
