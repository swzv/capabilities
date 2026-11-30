import { lstat, realpath } from 'node:fs/promises'
import { join } from 'node:path'

const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i

export function workspacePath(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) throw new Error('Expected a workspace-relative path')
  const parts = value.split('/')
  if (parts.some((part) => !part || /[\\:*?"<>|\u0000-\u001f\u007f]/.test(part) || /[. ]$/.test(part) || reserved.test(part))) {
    throw new Error('Invalid workspace path')
  }
  if (parts.some((part) => /^(?:\.git|\.capabilities|\.env(?:\.|$))/i.test(part))) {
    throw new Error('Protected workspace path')
  }
  return value
}

export async function resolveWorkspaceFile(root: string, path: string): Promise<string> {
  const parts = workspacePath(path).split('/')
  let current = await realpath(root)
  for (const part of parts.slice(0, -1)) {
    current = join(current, part)
    if (!(await lstat(current)).isDirectory()) throw new Error('Workspace path crosses a link or non-directory')
  }
  return join(current, parts[parts.length - 1])
}
