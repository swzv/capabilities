import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseManifest } from '../dist/index.js'
import { declaration, manifest } from '../test-support/contracts.mjs'

test("manifest format rejects string versions", () => {
  assert.throws(() => parseManifest(manifest('review', { "format":"1" })), { message: "Invalid capability metadata" })
})

test("capability identifiers reject uppercase aliases", () => {
  assert.throws(() => parseManifest(manifest('review', { "id":"Review" })), { message: "Invalid capability metadata" })
})

test("capability identifiers enforce the portable length limit", () => {
  assert.throws(() => parseManifest(manifest('review', { "id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" })), { message: "Invalid capability metadata" })
})

test("manifest version rejects leading zero components", () => {
  assert.throws(() => parseManifest(manifest('review', { "version":"01.2.3" })), { message: "Invalid capability metadata" })
})

test("manifest version rejects implicit prerelease negotiation", () => {
  assert.throws(() => parseManifest(manifest('review', { "version":"1.0.0-beta" })), { message: "Invalid capability metadata" })
})

test("manifest version limits numeric component width", () => {
  assert.throws(() => parseManifest(manifest('review', { "version":"1000000000.0.0" })), { message: "Invalid capability metadata" })
})

test("capabilities require a meaningful description", () => {
  assert.throws(() => parseManifest(manifest('review', { "description":"   " })), { message: "Invalid capability metadata" })
})

test("skills require nonblank instruction content", () => {
  assert.throws(() => parseManifest(manifest('review', { instructions: "\n\t " })), { message: "A skill requires instructions" })
})

test("format one rejects unknown capability kinds", () => {
  assert.throws(() => parseManifest(manifest('review', { "kind":"service" })), { message: "Unknown capability kind" })
})

test("unknown manifest fields fail closed", () => {
  assert.throws(() => parseManifest(manifest('review', { "executable":"program" })), { message: "Unknown manifest property" })
})

test("registry markers reject directory separators", () => {
  assert.throws(() => parseManifest(manifest('review', { "markers":["docs/guide"] })), { message: "Invalid capability metadata" })
})

test("registry markers reject trailing Windows dots", () => {
  assert.throws(() => parseManifest(manifest('review', { "markers":["package.json."] })), { message: "Invalid capability metadata" })
})

test("tools require a valid host handler identifier", () => {
  assert.throws(() => parseManifest(manifest('review', { "kind":"tool","handler":"shell.exe", instructions: undefined })), { message: "Invalid handler or secret name" })
})

test("secret declarations use portable environment names", () => {
  assert.throws(() => parseManifest(manifest('review', { "kind":"agent","handler":"delegate","secrets":["my-token"], instructions: undefined })), { message: "Invalid handler or secret name" })
})

test("hooks require a valid event identifier", () => {
  assert.throws(() => parseManifest(manifest('review', { "kind":"hook","event":"file:save","steps":["review"], instructions: undefined })), { message: "A hook requires an event name" })
})

test("compositions reject empty execution plans", () => {
  assert.throws(() => parseManifest(manifest('review', { "kind":"workflow","steps":[], instructions: undefined })), { message: "Expected capability steps" })
})

test("structured workflow steps reject unknown input selectors", () => {
  assert.throws(() => parseManifest(manifest('review', { "kind":"workflow","steps":[{"capability":"review","input":"current"}], instructions: undefined })), { message: "Expected capability steps" })
})

test("workflow steps reject undeclared extra properties", () => {
  assert.throws(() => parseManifest(manifest('review', { "kind":"workflow","steps":[{"capability":"review","condition":true}], instructions: undefined })), { message: "Expected capability steps" })
})

test("compositions reject unknown output projections", () => {
  assert.throws(() => parseManifest(manifest('review', { "kind":"command","steps":["review"],"result":"first", instructions: undefined })), { message: "Invalid composition result" })
})

test('maximum length portable identifiers are accepted', () => {
  const id = 'a' + '-'.repeat(62)
  assert.equal(parseManifest(manifest(id)).id, id)
})

test('zero versions and dotfile markers are accepted', () => {
  const parsed = parseManifest(manifest('review', { version: '0.0.0', markers: ['.editorconfig'] }))
  assert.deepEqual([parsed.version, parsed.markers], ['0.0.0', ['.editorconfig']])
})

test('structured and legacy workflow declarations coexist', () => {
  const steps = ['first', { capability: 'next', input: 'previous' }]
  assert.deepEqual(parseManifest(declaration('review', { kind: 'workflow', steps, result: 'last' })).steps, steps)
})

test('direct manifest parsing enforces the format byte limit', () => {
  assert.throws(() => parseManifest(manifest('review', { instructions: 'x'.repeat(256 * 1024) })), /Manifest exceeds 256 KiB/)
})
