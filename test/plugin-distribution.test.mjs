import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const repository = new URL('../', import.meta.url)
const json = async (relative) => JSON.parse(await readFile(new URL(relative, repository), 'utf8'))

test('Codex and Claude Code ship one reachable shared shell skill', async () => {
  const codex = await json('.agents/plugins/marketplace.json')
  const claude = await json('.claude-plugin/marketplace.json')
  assert.equal(codex.name, claude.name)
  const [codexEntry] = codex.plugins
  const [claudeEntry] = claude.plugins
  assert.equal(codexEntry.source.source, 'local')
  assert.equal(codexEntry.source.path, claudeEntry.source)
  assert.equal(codexEntry.name, claudeEntry.name)

  const root = new URL(claudeEntry.source + '/', repository)
  const codec = await json(codexEntry.source.path + '/.codex-plugin/plugin.json')
  const manifest = await json(claudeEntry.source + '/.claude-plugin/plugin.json')
  assert.equal(codec.name, codexEntry.name)
  assert.equal(manifest.name, claudeEntry.name)
  assert.equal(codec.version, manifest.version)
  assert.equal(codec.requires_local_executor, true)
  const skill = await readFile(new URL(codec.skills + 'capabilities/SKILL.md', root), 'utf8')
  assert.match(skill, /^---\r?\nname: capabilities\r?\ndescription: /)
  for (const text of ['capable json', 'op":"plan', '--approvals', 'exact version']) assert.ok(skill.includes(text))
})
