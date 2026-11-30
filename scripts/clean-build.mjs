import { lstat, readdir, unlink } from 'node:fs/promises'

const dist = new URL('../dist/', import.meta.url)
const directory = await lstat(new URL('../dist', import.meta.url)).catch((error) => {
  if (error.code !== 'ENOENT') throw error
})
if (directory && !directory.isDirectory()) throw new Error('Expected a real dist directory')
if (directory) {
  for (const entry of await readdir(dist, { withFileTypes: true })) {
    if (entry.isFile() && /^[a-z][a-z0-9-]*(?:\.d\.ts|\.js)$/.test(entry.name)) {
      await unlink(new URL(entry.name, dist))
    }
  }
}
