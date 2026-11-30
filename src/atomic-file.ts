import { randomUUID } from 'node:crypto'
import { link, open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export async function writeAtomic(path: string, source: string, replace: boolean, mode = 0o600): Promise<void> {
  const temp = join(dirname(path), `.capabilities-${randomUUID()}.tmp`)
  const file = await open(temp, 'wx', mode)
  try {
    try {
      await file.writeFile(source, 'utf8')
    } finally {
      await file.close()
    }
    if (replace) await rename(temp, path)
    else await link(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}
