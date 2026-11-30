import { lstat, realpath } from 'node:fs/promises'
import { join } from 'node:path'

const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i

function matchesPath(left: string, right: string): boolean {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

export function workspacePath(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) throw new Error('Expected a workspace-relative path')
  const parts = value.split('/')
  if (parts.some((part) => !part || /[\\:*?"<>|\u0000-\u001f\u007f]/.test(part) || /[. ]$/.test(part) || reserved.test(part))) {
    throw new Error('Invalid workspace path')
  }
  if (parts.some((part) => /^(?:\.git$|\.capabilities$|\.env(?:\.|$))/i.test(part))) {
    throw new Error('Protected workspace path')
  }
  return value
}

export async function resolveWorkspaceFile(root: string, path: string): Promise<string> {
  const parts = workspacePath(path).split('/')
  let current = await realpath(root)
  for (const part of parts.slice(0, -1)) {
    current = join(current, part)
    if (!(await lstat(current)).isDirectory() || !matchesPath(await realpath(current), current)) {
      throw new Error('Workspace path crosses a link, alias, or non-directory')
    }
  }
  const target = join(current, parts[parts.length - 1])
  const existing = await realpath(target).catch((error: unknown) => {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
  })
  if (existing !== undefined && !matchesPath(existing, target)) throw new Error('Workspace path points to a link or alias')
  return target
}
