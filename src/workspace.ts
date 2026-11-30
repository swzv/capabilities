import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { resolve } from 'node:path'
import { writeAtomic } from './atomic-file.js'
import type { Json } from './manifest.js'
import type { Handler, Invocation } from './runtime.js'
import { resolveWorkspaceFile, workspacePath } from './workspace-path.js'

export type WorkspaceAccess = {
  root: string
  authorize: (operation: 'read' | 'write' | 'replace', path: string, request: Invocation) => boolean | Promise<boolean>
  maxBytes?: number
}

function objectInput(input: Json): Record<string, Json> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Expected a file request object')
  return input
}

export function workspaceHandlers({ root, authorize, maxBytes = 256 * 1024 }: WorkspaceAccess): Map<string, Handler> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 16 * 1024 * 1024) throw new Error('Invalid file size limit')
  const workspaceRoot = resolve(root)

  const read: Handler = async (input, _secrets, request) => {
    const path = workspacePath(objectInput(input).path)
    if (await authorize('read', path, request) !== true) throw new Error('Workspace read denied')
    const target = await resolveWorkspaceFile(workspaceRoot, path)
    if (!(await lstat(target)).isFile()) throw new Error('Expected a regular workspace file')
    const file = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      const info = await file.stat()
      if (!info.isFile() || info.nlink !== 1) throw new Error('Expected a regular workspace file without links')
      if (info.size > maxBytes) throw new Error('Workspace file exceeds size limit')
      const chunks: Buffer[] = []
      const buffer = Buffer.alloc(Math.min(maxBytes + 1, 64 * 1024))
      let total = 0
      while (total <= maxBytes) {
        const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, maxBytes + 1 - total))
        if (bytesRead === 0) return { path, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, total)) }
        chunks.push(Buffer.from(buffer.subarray(0, bytesRead)))
        total += bytesRead
      }
      throw new Error('Workspace file exceeds size limit')
    } finally {
      await file.close()
    }
  }

  const write: Handler = async (input, _secrets, request) => {
    const { path: rawPath, text, overwrite = false } = objectInput(input)
    const path = workspacePath(rawPath)
    if (typeof text !== 'string' || typeof overwrite !== 'boolean') throw new Error('Expected text and an optional overwrite flag')
    const bytes = Buffer.byteLength(text, 'utf8')
    if (bytes > maxBytes) throw new Error('Workspace file exceeds size limit')
    if (await authorize('write', path, request) !== true) throw new Error('Workspace write denied')
    if (overwrite && await authorize('replace', path, request) !== true) throw new Error('Workspace replacement denied')
    const target = await resolveWorkspaceFile(workspaceRoot, path)
    const existing = await lstat(target).catch((error: unknown) => {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
    })
    if (existing && (!existing.isFile() || existing.nlink !== 1)) throw new Error('Expected a regular workspace file without links')
    await writeAtomic(target, text, overwrite, existing?.mode && (existing.mode & 0o777))
    return { path, bytes }
  }
  return new Map([['read-file', read], ['write-file', write]])
}
