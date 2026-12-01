import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

const npm = process.env.npm_execpath
assert.ok(npm, 'Run this check with npm run test:package')
const scratchRoot = await realpath(tmpdir())
const directory = await mkdtemp(join(scratchRoot, 'capable-package-'))
const runNpm = (args, cwd) => execFileSync(process.execPath, [npm, ...args], { cwd, encoding: 'utf8' })

try {
  const [packed] = JSON.parse(runNpm(['pack', '--json', '--pack-destination', directory]))
  runNpm(['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', join(directory, packed.filename)], directory)
  const install = join(directory, 'node_modules', '@swzv', 'capabilities')
  const metadata = JSON.parse(await readFile(join(install, 'package.json'), 'utf8'))
  assert.equal(metadata.name, '@swzv/capabilities')
  execFileSync(process.execPath, ['--input-type=module', '-e', "import { AgentBridge } from '@swzv/capabilities'"], {
    cwd: directory,
  })
  await access(join(directory, 'node_modules', '.bin', process.platform === 'win32' ? 'capable.cmd' : 'capable'))
  await access(join(install, 'INSTALL.md'))
  const entry = join(install, metadata.bin.capable)
  const command = (args, input) => execFileSync(process.execPath, [entry, ...args], {
    cwd: directory, encoding: 'utf8', input,
  })
  const reply = JSON.parse(command(['json'], '{"version":1,"op":"info"}'))
  assert.equal(reply.result.protocol, 1)
  const catalog = join(install, 'examples', 'catalog', 'catalog.json')
  assert.equal(JSON.parse(command(['catalog', 'verify', catalog])).releases.length, 1)
  console.log('Verified scoped SDK import, offline installation, capable JSON, and the packaged starter catalog')
} finally {
  const target = await realpath(directory)
  assert.equal(dirname(target), scratchRoot)
  assert.ok(basename(target).startsWith('capable-package-'))
  await rm(target, { recursive: true, force: true })
}
