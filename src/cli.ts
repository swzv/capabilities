#!/usr/bin/env node
import { createInterface } from 'node:readline/promises'
import { Catalog, buildCatalog } from './catalog.js'
import { runJsonCli } from './json-cli.js'
import { isScope, type Json } from './manifest.js'
import { Runtime } from './runtime.js'
import { CapabilityStore, Registry, readManifestFile } from './store.js'

const help = `Usage: capable <command>

  json [--lines] [--approvals <file>] [--timeout-ms <ms>]

  registry add <registry-directory> <manifest.json>
  registry list <registry-directory>
  catalog build <registry-directory> <name>
  catalog list <catalog.json path or URL>
  catalog search <catalog.json path or URL> <query>
  catalog verify <catalog.json path or URL>
  catalog install <global|project> <catalog.json path or URL> <id> <version> <sha256>
  setup list
  setup create <manifest.json>
  setup install <registry-directory> <id> <version> <sha256>
  setup remove <id>
  reshape list
  reshape suggest <registry-directory>
  reshape create <manifest.json>
  reshape install <registry-directory> <id> <version> <sha256>
  reshape remove <id>
  run <global|project> <id> [--input <payload.json>]
  dispatch <event> [--input <payload.json>]

Setup manages ~/.capabilities/global. Reshape uses .capabilities/project in the current directory.
Run and dispatch ask for terminal approval. Host tools and agents are registered through the SDK.`

async function invocationInput(args: string[]): Promise<Json> {
  if (args.length === 0) return null
  if (args.length !== 2 || args[0] !== '--input') throw new Error('Expected --input <payload.json>')
  const source = await readManifestFile(args[1])
  try {
    return JSON.parse(source) as Json
  } catch {
    throw new Error('Invalid invocation input JSON')
  }
}

async function main(args: string[]): Promise<unknown> {
  const [command, action, ...values] = args
  const store = new CapabilityStore()
  if (!command || (args.length === 1 && ['--help', '-h'].includes(command))) {
    console.log(help)
    return
  }

  if (command === 'json') {
    for await (const result of runJsonCli(store, args.slice(1))) {
      if (!result.ok) process.exitCode = 1
      await new Promise<void>((resolve, reject) =>
        process.stdout.write(JSON.stringify(result) + '\n', (error) => error ? reject(error) : resolve()))
    }
    return
  }

  if (command === 'registry') {
    if (action === 'add' && values.length === 2) return new Registry(values[0]).add(await readManifestFile(values[1]))
    if (action === 'list' && values.length === 1) return new Registry(values[0]).list()
  }

  if (command === 'catalog') {
    if (action === 'build' && values.length === 2) return buildCatalog(values[0], values[1])
    if (action === 'list' && values.length === 1) return new Catalog(values[0]).list()
    if (action === 'search' && values.length === 2) return new Catalog(values[0]).search(values[1])
    if (action === 'verify' && values.length === 1) return new Catalog(values[0]).verify()
    if (action === 'install' && values.length === 5) {
      const [scope, source, name, pin, digest] = values
      if (!isScope(scope)) throw new Error('Expected a global or project scope')
      return store.install(scope, new Catalog(source), name, pin, digest)
    }
  }

  if (command === 'setup' || command === 'reshape') {
    const scope = command === 'setup' ? 'global' : 'project'
    if (action === 'list' && values.length === 0) return store.list(scope)
    if (action === 'create' && values.length === 1) return store.create(scope, await readManifestFile(values[0]))
    if (action === 'remove' && values.length === 1) return { removed: await store.remove(scope, values[0]) }
    if (action === 'install' && values.length === 4) {
      const [path, name, pin, digest] = values
      return store.install(scope, new Registry(path), name, pin, digest)
    }
    if (command === 'reshape' && action === 'suggest' && values.length === 1) {
      return store.reshape(new Registry(values[0]))
    }
  }

  const run = command === 'run' && isScope(action) && values.length > 0
  const dispatch = command === 'dispatch' && action
  if (run || dispatch) {
    const input = await invocationInput(run ? values.slice(1) : values)
    if (!process.stdin.isTTY || !process.stderr.isTTY) throw new Error('Execution requires an interactive terminal')
    const prompt = createInterface({ input: process.stdin, output: process.stderr })
    const runtime = new Runtime(store, {
      authorize: async ({ scope, id, version, digest, root }) => {
        const answer = await prompt.question(`Run ${scope}:${id}@${version} (${digest}) from ${root}? [y/N] `)
        return answer.trim().toLowerCase() === 'y'
      },
    })
    try {
      if (run) return await runtime.invoke(values[0], input, action)
      return await runtime.dispatch(action, input)
    } finally {
      prompt.close()
    }
  }

  throw new Error('Invalid arguments. See capable --help')
}

try {
  const result = await main(process.argv.slice(2))
  if (result !== undefined) console.log(JSON.stringify(result, null, 2))
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Capability operation failed')
  process.exitCode = 1
}
