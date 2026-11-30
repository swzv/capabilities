import { extname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { PluginLoader } from './bridge.js'
import { readManifestFile } from './store.js'

export function modulePlugin(path: string | URL): PluginLoader {
  if (path instanceof URL && (path.protocol !== 'file:' || path.hostname || path.search || path.hash)) {
    throw new Error('Expected a local file URL for the plugin entry')
  }
  const entry = path instanceof URL ? fileURLToPath(path) : resolve(path)
  if (extname(entry).toLowerCase() !== '.mjs') throw new Error('Expected a trusted .mjs plugin entry')
  return async (identity) => {
    const url = pathToFileURL(entry)
    url.searchParams.set('revision', identity.revision)
    const module: { default?: PluginLoader } = await import(url.href)
    if (typeof module.default !== 'function') throw new Error('Plugin module must export a default factory')
    return module.default(identity)
  }
}

export function manifestPlugin(path: string, ...additionalPaths: string[]): PluginLoader {
  const entries = [path, ...additionalPaths].map((entry) => resolve(entry))
  return async () => {
    const contributions = []
    for (const entry of entries) contributions.push({ manifest: await readManifestFile(entry) })
    return { contributions }
  }
}
