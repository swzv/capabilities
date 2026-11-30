import { record } from './manifest.js'

export function encodeBoundedJson(value: unknown, limit: number): string | undefined {
  const tokens: string[] = []
  let remaining = limit
  let values = 131_072

  function append(token: string): boolean {
    remaining -= Buffer.byteLength(token, 'utf8')
    if (remaining < 0) return false
    tokens.push(token)
    return true
  }

  function string(text: string): boolean {
    return text.length + 2 <= remaining && append(JSON.stringify(text))
  }

  function encode(item: unknown, depth: number): boolean {
    if (depth > 64 || --values < 0) return false
    if (item === null || typeof item === 'boolean') return append(String(item))
    if (typeof item === 'string') return string(item)
    if (typeof item === 'number') return Number.isFinite(item) && append(JSON.stringify(item))
    if (Array.isArray(item)) {
      if (!append('[')) return false
      for (let index = 0; index < item.length; index++) {
        if (index > 0 && !append(',')) return false
        if (!encode(Object.getOwnPropertyDescriptor(item, index)?.value, depth + 1)) return false
      }
      return append(']')
    }
    if (!record(item)) return false
    const prototype = Object.getPrototypeOf(item)
    if (prototype !== null && prototype !== Object.prototype) return false
    if (!append('{')) return false
    let first = true
    for (const key of Object.keys(item)) {
      if ((!first && !append(',')) || !string(key) || !append(':')) return false
      if (!encode(Object.getOwnPropertyDescriptor(item, key)?.value, depth + 1)) return false
      first = false
    }
    return append('}')
  }

  return encode(value, 0) ? tokens.join('') : undefined
}
