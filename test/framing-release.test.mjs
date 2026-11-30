import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { handleJsonLines } from '../dist/index.js'
import { project } from '../test-support/contracts.mjs'

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url))
const info = '{"version":1,"op":"info"}'
const list = '{"version":1,"op":"list"}'
const host = { list: async () => [], invoke: async (_id, input) => input }
const responseCode = (response) => response.ok ? 'ok' : response.error.code
const codes = (results) => results.map(responseCode)

async function* chunks(parts) {
  for (const part of parts) yield Buffer.from(part)
}

async function collect(parts, runtime = host, options) {
  const results = []
  for await (const response of handleJsonLines(runtime, chunks(parts), options)) results.push(response)
  return results
}

function launch(workspace, args, input) {
  return spawnSync(process.execPath, [cli, 'json', ...args], { cwd: workspace, input, encoding: 'utf8' })
}

test('line mode leaves an empty stream without a response', async (t) => {
  assert.deepEqual(codes(await collect([])), [])
})

test('line mode ignores empty chunks between data', async (t) => {
  assert.deepEqual(codes(await collect(['', info, '', '\n', ''])), ['ok'])
})

test('line mode processes multiple frames in a single chunk', async (t) => {
  assert.deepEqual(codes(await collect([info + '\n' + list + '\n'])), ['ok', 'ok'])
})

test('line mode buffers requests until their delimiter arrives', async (t) => {
  assert.deepEqual(codes(await collect([info.slice(0, 5), info.slice(5), '\n'])), ['ok'])
})

test('line mode accepts CRLF separators split across chunks', async (t) => {
  assert.deepEqual(codes(await collect([info + '\r', '\n', list + '\r', '\n'])), ['ok', 'ok'])
})

test('line mode rejects an unterminated final request', async (t) => {
  assert.deepEqual(codes(await collect([info])), ['invalid-request'])
})

test('line mode preserves completed replies before an incomplete tail', async (t) => {
  assert.deepEqual(codes(await collect([info + '\n' + list])), ['ok', 'invalid-request'])
})

test('line mode reports blank frames without dropping following requests', async (t) => {
  assert.deepEqual(codes(await collect(['\n' + info + '\n'])), ['invalid-request', 'ok'])
})

test('line mode reports consecutive blank frames individually', async (t) => {
  assert.deepEqual(codes(await collect(['\n\n\n'])), ['invalid-request', 'invalid-request', 'invalid-request'])
})

test('line mode rejects invalid UTF8 and decodes the next valid frame', async (t) => {
  assert.deepEqual(codes(await collect([[0xff], '\n', info + '\n'])), ['invalid-request', 'ok'])
})

test('line mode rejects a UTF8 BOM before a document', async (t) => {
  assert.deepEqual(codes(await collect([[0xef, 0xbb, 0xbf], info + '\n'])), ['invalid-request'])
})

test('line mode recovers after malformed JSON in the middle of a stream', async (t) => {
  assert.deepEqual(codes(await collect([info + '\n{bad}\n' + list + '\n'])), ['ok', 'invalid-request', 'ok'])
})

test('line mode accepts frames exactly at the byte limit', async (t) => {
  assert.deepEqual(codes(await collect([info.padEnd(256 * 1024, ' ') + '\n'])), ['ok'])
})

test('line mode discards an oversized frame and resumes at its delimiter', async (t) => {
  assert.deepEqual(codes(await collect([' '.repeat(256 * 1024), '  \n' + info + '\n'])), ['invalid-request', 'ok'])
})

test('line mode reports an oversized unterminated final frame once', async (t) => {
  assert.deepEqual(codes(await collect([' '.repeat(256 * 1024 + 1)])), ['invalid-request'])
})

test('line mode treats escaped newlines as payload data', async (t) => {
  assert.deepEqual(codes(await collect(['{"version":1,"op":"invoke","id":"echo","input":"a\\nb"}\n'])), ['ok'])
})

test('line mode decodes UTF8 code points spanning chunks', async (t) => {
  const message = Buffer.from('{"version":1,"op":"invoke","id":"echo","input":"雪"}\n')
  const index = message.indexOf(Buffer.from('雪'))
  const output = await collect([message.subarray(0, index + 1), message.subarray(index + 1)])
  assert.equal(output[0].result, '雪')
})

test('line mode uses bytes rather than characters for frame limits', async (t) => {
  const input = JSON.stringify({ version: 1, op: 'invoke', id: 'echo', input: '雪'.repeat(100_000) })
  assert.ok(input.length < 256 * 1024)
  assert.deepEqual(codes(await collect([input + '\n'])), ['invalid-request'])
})

test('line mode uses separate host options for every valid frame', async (t) => {
  let optionsCalls = 0
  const value = (await collect([info + '\n{bad}\n' + info + '\n'], host, () => { optionsCalls++; return {} }))
  assert.deepEqual(codes(value), ['ok', 'invalid-request', 'ok'])
  assert.equal(optionsCalls, 3)
})

test('line mode does not consume another chunk before its response is requested', async (t) => {
  let read = 0
  async function* source() { read++; yield Buffer.from(info + '\n'); read++; yield Buffer.from(info + '\n') }
  const iterable = handleJsonLines(host, source())
  assert.equal((await iterable.next()).value.ok, true)
  assert.equal(read, 1)
  assert.equal((await iterable.next()).value.ok, true)
  assert.equal(read, 2)
  assert.equal((await iterable.next()).done, true)
})

test('shell line mode preserves reply order after a bad request', async (t) => {
  const { workspace } = await project(t)
  const result = launch(workspace, ['--lines'], info + '\ninvalid\n' + info + '\n')
  assert.equal(result.status, 1, result.stderr)
  assert.deepEqual(codes(result.stdout.trim().split('\n').map((line) => JSON.parse(line))), ['ok', 'invalid-request', 'ok'])
})

test('shell line mode rejects duplicate options', async (t) => {
  const { workspace } = await project(t)
  const result = launch(workspace, ['--lines', '--lines'], info + '\n')
  assert.equal(result.status, 1)
  assert.equal(JSON.parse(result.stdout).error.code, 'invalid-request')
})

test('shell deadline rejects a missing duration', async (t) => {
  const { workspace } = await project(t)
  const result = launch(workspace, ['--timeout-ms'], info)
  assert.equal(result.status, 1)
  assert.equal(JSON.parse(result.stdout).error.code, 'invalid-request')
})

test('shell deadline rejects a zero duration', async (t) => {
  const { workspace } = await project(t)
  const result = launch(workspace, ['--timeout-ms', '0'], info)
  assert.equal(result.status, 1)
  assert.equal(JSON.parse(result.stdout).error.code, 'invalid-request')
})

test('shell deadline rejects intervals beyond the maximum', async (t) => {
  const { workspace } = await project(t)
  const result = launch(workspace, ['--timeout-ms', '120001'], info)
  assert.equal(result.status, 1)
  assert.equal(JSON.parse(result.stdout).error.code, 'invalid-request')
})

test('shell deadline accepts the documented upper bound', async (t) => {
  const { workspace } = await project(t)
  const result = launch(workspace, ['--timeout-ms', '120000'], info)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).result.protocol, 1)
})

test('legacy shell mode still supports multiline JSON as one EOF request', async (t) => {
  const { workspace } = await project(t)
  const result = launch(workspace, [], '{\n  "version":1,\n  "op":"info"\n}')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).result.protocol, 1)
})

test('line mode assembles heavily fragmented frames in a fixed buffer', async () => {
  const input = Buffer.from(info.padEnd(16 * 1024, ' ') + '\n')
  const fragments = [...input].map((byte) => [byte])
  assert.deepEqual(codes(await collect(fragments)), ['ok'])
})

test('persistent shell clients get replies before they close stdin', { timeout: 5000 }, async (t) => {
  const { workspace, home } = await project(t)
  const child = spawn(process.execPath, [cli, 'json', '--lines'], {
    cwd: workspace, env: { ...process.env, HOME: home, USERPROFILE: home },
  })
  const exited = once(child, 'exit')
  t.after(() => { if (child.exitCode === null) child.kill() })
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  child.stdin.write(info + '\n')
  assert.equal(JSON.parse((await replies.next()).value).result.protocol, 1)
  child.stdin.write(list + '\n')
  assert.deepEqual(JSON.parse((await replies.next()).value).result, [])
  child.stdin.end()
  assert.equal((await exited)[0], 0)
})
