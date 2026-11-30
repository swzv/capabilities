import assert from 'node:assert/strict'
import { link, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { workspaceHandlers } from '../dist/index.js'
import { workspacePath } from '../dist/workspace-path.js'
import { invocation, project } from '../test-support/contracts.mjs'

function files(root, authorize = () => true, maxBytes) {
  const bindings = workspaceHandlers({ root, authorize, maxBytes })
  return {
    read: (path) => bindings.get('read-file')({ path }, {}, invocation),
    write: (path, text, overwrite) => bindings.get('write-file')({ path, text, overwrite }, {}, invocation),
  }
}

test('workspace paths reject parent traversal', () => {
  assert.throws(() => workspacePath("../outside.txt"), { message: 'Invalid workspace path' })
})

test('workspace paths reject embedded parent traversal', () => {
  assert.throws(() => workspacePath("docs/../outside.txt"), { message: 'Invalid workspace path' })
})

test('workspace paths reject Unix absolute paths', () => {
  assert.throws(() => workspacePath("/etc/hosts"), { message: 'Invalid workspace path' })
})

test('workspace paths reject Windows drive paths', () => {
  assert.throws(() => workspacePath("C:/notes.txt"), { message: 'Invalid workspace path' })
})

test('workspace paths reject Windows separator aliases', () => {
  assert.throws(() => workspacePath("docs\\notes.txt"), { message: 'Invalid workspace path' })
})

test('workspace paths reject Windows alternate data streams', () => {
  assert.throws(() => workspacePath("docs/note.txt:stream"), { message: 'Invalid workspace path' })
})

test('workspace paths reject reserved Windows devices', () => {
  assert.throws(() => workspacePath("docs/CON.txt"), { message: 'Invalid workspace path' })
})

test('workspace paths reject superscript Windows device aliases', () => {
  assert.throws(() => workspacePath("LPT².log"), { message: 'Invalid workspace path' })
})

test('workspace paths reject blank path segments', () => {
  assert.throws(() => workspacePath("docs//notes.txt"), { message: 'Invalid workspace path' })
})

test('workspace paths reject trailing Windows spaces', () => {
  assert.throws(() => workspacePath("docs/file.txt "), { message: 'Invalid workspace path' })
})

test('workspace paths reject control characters', () => {
  assert.throws(() => workspacePath("docs/notes\u0000.txt"), { message: 'Invalid workspace path' })
})

test('workspace paths block nested environment variants', () => {
  assert.throws(() => workspacePath("docs/.ENV.local"), { message: 'Protected workspace path' })
})

test('workspace paths block Git metadata', () => {
  assert.throws(() => workspacePath("repo/.git/config"), { message: 'Protected workspace path' })
})

test('workspace paths block local capability controls', () => {
  assert.throws(() => workspacePath(".capabilities/project/lock"), { message: 'Protected workspace path' })
})

test('workspace writes preserve multibyte byte counts', async (t) => {
  const { workspace } = await project(t)
  const { read, write } = files(workspace)
  assert.deepEqual(await write('notes.txt', 'é'), { path: 'notes.txt', bytes: 2 })
  assert.deepEqual(await read('notes.txt'), { path: 'notes.txt', text: 'é' })
})

test('workspace reads preserve byte order marks and line endings', async (t) => {
  const { workspace } = await project(t)
  const source = '\uFEFFfirst\r\nsecond\r\n'
  await writeFile(join(workspace, 'notes.txt'), source)
  assert.equal((await files(workspace).read('notes.txt')).text, source)
})

test('workspace reads deny access before touching the filesystem', async (t) => {
  const { workspace } = await project(t)
  const { read } = files(workspace, (op, path, request) => {
    assert.deepEqual([op, path, request.id], ['read', 'missing.txt', 'test'])
    return false
  })
  await assert.rejects(read('missing.txt'), /Workspace read denied/)
})

test('workspace writes deny creation before touching the filesystem', async (t) => {
  const { workspace } = await project(t)
  await assert.rejects(files(workspace, () => false).write('notes.txt', 'hello'), /Workspace write denied/)
  assert.deepEqual(await readdir(workspace), [])
})

test('workspace writes default to create only', async (t) => {
  const { workspace } = await project(t)
  const { write } = files(workspace)
  await write('notes.txt', 'first')
  await assert.rejects(write('notes.txt', 'second'), { code: 'EEXIST' })
  assert.deepEqual(await readdir(workspace), ['notes.txt'])
  assert.equal(await readFile(join(workspace, 'notes.txt'), 'utf8'), 'first')
})

test('workspace replacements require independent approval', async (t) => {
  const { workspace } = await project(t)
  const operations = []
  const { write } = files(workspace, (op) => { operations.push(op); return op !== 'replace' })
  await write('notes.txt', 'first')
  await assert.rejects(write('notes.txt', 'second', true), /Workspace replacement denied/)
  assert.deepEqual(operations, ['write', 'write', 'replace'])
  assert.equal(await readFile(join(workspace, 'notes.txt'), 'utf8'), 'first')
})

test('approved workspace replacements remove stale tail bytes', async (t) => {
  const { workspace } = await project(t)
  const { read, write } = files(workspace)
  await write('notes.txt', 'first version')
  await write('notes.txt', 'new', true)
  assert.equal((await read('notes.txt')).text, 'new')
})

test('workspace reads enforce configured byte limits', async (t) => {
  const { workspace } = await project(t)
  await writeFile(join(workspace, 'notes.txt'), 'four')
  await assert.rejects(files(workspace, () => true, 3).read('notes.txt'), /exceeds size limit/)
})

test('workspace writes enforce limits on UTF8 bytes', async (t) => {
  const { workspace } = await project(t)
  await assert.rejects(files(workspace, () => true, 3).write('notes.txt', '界字'), /exceeds size limit/)
  assert.deepEqual(await readdir(workspace), [])
})

test('workspace text reads reject invalid UTF8', async (t) => {
  const { workspace } = await project(t)
  await writeFile(join(workspace, 'binary.txt'), Uint8Array.from([255, 254]))
  await assert.rejects(files(workspace).read('binary.txt'), { code: 'ERR_ENCODING_INVALID_ENCODED_DATA' })
})

test('workspace operations reject linked parent directories', async (t) => {
  const { root, workspace } = await project(t)
  const outside = join(root, 'outside')
  await mkdir(outside)
  await writeFile(join(outside, 'notes.txt'), 'outside')
  await symlink(outside, join(workspace, 'linked'), 'junction')
  const { read, write } = files(workspace)
  await assert.rejects(read('linked/notes.txt'), /crosses a link/)
  await assert.rejects(write('linked/new.txt', 'wrong'), /crosses a link/)
})

test('workspace reads reject hard links to outside files', async (t) => {
  const { root, workspace } = await project(t)
  const outside = join(root, 'outside.txt')
  await writeFile(outside, 'outside')
  await link(outside, join(workspace, 'linked.txt'))
  await assert.rejects(files(workspace).read('linked.txt'), /without links/)
})

test('workspace replacements reject hard linked destinations', async (t) => {
  const { root, workspace } = await project(t)
  const outside = join(root, 'outside.txt')
  await writeFile(outside, 'outside')
  await link(outside, join(workspace, 'linked.txt'))
  await assert.rejects(files(workspace).write('linked.txt', 'wrong', true), /without links/)
  assert.equal(await readFile(outside, 'utf8'), 'outside')
})

test('ordinary Git configuration dotfiles remain available to workspace readers', async (t) => {
  const { workspace } = await project(t)
  await writeFile(join(workspace, '.gitignore'), 'build/\n')
  assert.equal((await files(workspace).read('.gitignore')).text, 'build/\n')
})
