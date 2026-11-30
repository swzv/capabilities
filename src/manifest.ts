export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type Scope = 'global' | 'project'
export const manifestSizeLimit = 256 * 1024

type Metadata = {
  format: 1
  id: string
  version: string
  description: string
  homepage?: string
  markers?: string[]
}

type Composition = { steps: Step[]; result?: 'all' | 'last' }

export type Step = string | { capability: string; input?: 'original' | 'previous' | 'none' }

export type Manifest = Metadata & (
  | { kind: 'skill'; instructions: string }
  | { kind: 'tool' | 'agent'; handler: string; secrets?: string[] }
  | (Composition & { kind: 'command' | 'workflow' })
  | (Composition & { kind: 'hook'; event: string })
)

export function id(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{0,62}$/.test(value)
}

export function version(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){2}$/.test(value)
}

export function homepage(value: unknown): value is string {
  if (typeof value !== 'string' || value !== value.trim()) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

export function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}

export function isScope(value: unknown): value is Scope {
  return value === 'global' || value === 'project'
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function strings(value: unknown, check: (item: unknown) => boolean): value is string[] {
  return Array.isArray(value) && value.every(check)
}

function marker(value: unknown): boolean {
  return typeof value === 'string' && value.length <= 128 && /^[a-zA-Z0-9_.-]+$/.test(value)
    && !value.startsWith('..') && !value.endsWith('.')
}

function step(value: unknown): value is Step {
  return id(value) || (record(value) && id(value.capability)
    && (value.input === undefined || value.input === 'original' || value.input === 'previous' || value.input === 'none')
    && Object.keys(value).every((key) => key === 'capability' || key === 'input'))
}

export function parseManifest(source: string): Manifest {
  if (Buffer.byteLength(source, 'utf8') > manifestSizeLimit) throw new Error('Manifest exceeds 256 KiB')
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    throw new Error('Invalid manifest JSON')
  }
  if (!record(value) || value.format !== 1 || !id(value.id) || !version(value.version)
    || !nonempty(value.description) || (value.homepage !== undefined && !homepage(value.homepage))
    || (value.markers !== undefined && !strings(value.markers, marker))) {
    throw new Error('Invalid capability metadata')
  }

  const allowed = new Set(['format', 'id', 'version', 'description', 'homepage', 'markers', 'kind'])
  switch (value.kind) {
    case 'skill':
      if (!nonempty(value.instructions)) throw new Error('A skill requires instructions')
      allowed.add('instructions')
      break
    case 'tool':
    case 'agent':
      if (!id(value.handler) || (value.secrets !== undefined && !strings(value.secrets,
        (name) => typeof name === 'string' && /^[A-Z_][A-Z0-9_]{0,63}$/.test(name)))) {
        throw new Error('Invalid handler or secret name')
      }
      allowed.add('handler').add('secrets')
      break
    case 'hook':
      if (!id(value.event)) throw new Error('A hook requires an event name')
      allowed.add('event')
      // Hooks run the same ordered steps as commands and workflows.
    case 'command':
    case 'workflow':
      if (!Array.isArray(value.steps) || value.steps.length === 0 || !value.steps.every(step)) throw new Error('Expected capability steps')
      if (value.result !== undefined && value.result !== 'all' && value.result !== 'last') throw new Error('Invalid composition result')
      allowed.add('steps').add('result')
      break
    default:
      throw new Error('Unknown capability kind')
  }
  if (Object.keys(value).some((key) => !allowed.has(key))) throw new Error('Unknown manifest property')
  return value as Manifest
}
