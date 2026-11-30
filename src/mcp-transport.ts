import { Client, SSEClientTransport, StreamableHTTPClientTransport, type FetchLike, type Transport } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

export type McpEndpoint =
  | { transport: 'stdio'; command: string; args?: readonly string[]; cwd?: string; env?: Readonly<Record<string, string>> }
  | { transport: 'http' | 'sse'; url: string; bearerSecret?: string }

export type McpConnection = { endpoint: McpEndpoint; timeoutMs?: number; protocol?: 'auto' | 'legacy' }

export function mcpConnection({ endpoint, timeoutMs = 30_000, protocol = 'auto' }: McpConnection) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) throw new Error('Invalid MCP timeout')
  const target = structuredClone(endpoint)
  let transport: (secrets: Readonly<Record<string, string>>) => Transport
  if (target.transport === 'stdio') {
    if (!target.command.trim()) throw new Error('MCP requires a stdio executable')
    transport = () => new StdioClientTransport({
      command: target.command, args: target.args ? [...target.args] : undefined,
      cwd: target.cwd, env: target.env ? { ...target.env } : undefined, stderr: 'ignore', maxBufferSize: 2 * 1024 * 1024,
    })
  } else {
    const url = new URL(target.url)
    const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) || url.username || url.password || url.hash) {
      throw new Error('MCP HTTP requires HTTPS or a credential-free loopback URL')
    }
    transport = (secrets) => {
      const token = target.bearerSecret ? secrets[target.bearerSecret] : undefined
      if (target.bearerSecret && !token) throw new Error('MCP bearer secret unavailable')
      const fetchEndpoint: FetchLike = (input, init) => {
        const address = new URL(input instanceof Request ? input.url : input)
        if (address.origin !== url.origin || address.username || address.password) {
          throw new Error('MCP request left the configured origin')
        }
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
        if (token) headers.set('Authorization', 'Bearer ' + token)
        const deadline = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline
        return fetch(input, { ...init, headers, signal, redirect: 'error' })
      }
      if (target.transport === 'sse') {
        return new SSEClientTransport(url, { redirectPolicy: 'same-origin', fetch: fetchEndpoint })
      }
      return new StreamableHTTPClientTransport(url, {
        redirectPolicy: 'same-origin',
        fetch: fetchEndpoint,
      })
    }
  }

  return async <Result>(secrets: Readonly<Record<string, string>>, call: (client: Client, timeout: number) => Promise<Result>) => {
    const mode = target.transport === 'sse' ? 'legacy' : protocol
    const client = new Client({ name: 'tink-capabilities', version: '0.2.0' }, { versionNegotiation: { mode } })
    try {
      await client.connect(transport(secrets), { timeout: timeoutMs })
      return await call(client, timeoutMs)
    } catch {
      throw new Error('MCP request failed')
    } finally {
      await client.close().catch(() => undefined)
    }
  }
}
