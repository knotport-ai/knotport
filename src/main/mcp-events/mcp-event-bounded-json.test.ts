import { afterEach, describe, expect, it, vi } from 'vitest'
import { boundedJson } from './mcp-event-bounded-json'

const ROOMY = { bytes: 1_000_000, depth: 1_000 }

/** Objects and arrays by turns, `depth` of them inside one another. */
function nested(depth: number): unknown {
  let value: unknown = 1
  for (let level = depth; level > 0; level -= 1) {
    value = level % 2 === 0 ? [value] : { a: value }
  }
  return value
}

describe('JSON text up to a limit', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['an empty object', '{}'],
    ['an empty array', '[]'],
    ['nothing', 'null'],
    ['plain values', '{"a":1,"b":-0.5,"c":1e+300,"d":true,"e":false,"f":null,"g":""}'],
    ['lists in lists', '[[],[{}],[1,[2,[3]]],{"a":[{"b":[]}]}]'],
    [
      'text to escape',
      JSON.stringify({ '"\\\n\u0001': '\u2028 \ud83d\ude00 \u20ac \\u0041 \ud800' })
    ],
    ['names an object already has', '{"__proto__":{"a":1},"toJSON":1,"constructor":null}'],
    ['numbers for names', '{"2":"b","10":"c","a":0}']
  ])('is what JSON.stringify gives for %s', (_name, json) => {
    const value: unknown = JSON.parse(json)
    expect(boundedJson(value, ROOMY)).toBe(JSON.stringify(value))
  })

  it.each([
    ['one byte each', { text: 'xxxx', list: [1, 2] }],
    ['several bytes each', { '\u20ac': ['\ud83d\ude00', '\u00e9'] }],
    ['escapes', ['\n\u0001"', '\ud800']]
  ])('fits to the very byte, in UTF-8, with %s', (_name, value) => {
    const json = JSON.stringify(value)
    const bytes = Buffer.byteLength(json)
    expect(boundedJson(value, { ...ROOMY, bytes })).toBe(json)
    expect(boundedJson(value, { ...ROOMY, bytes: bytes - 1 })).toBeNull()
  })

  it('counts objects and arrays inside one another, to the very level', () => {
    const limits = { ...ROOMY, depth: 50 }
    expect(boundedJson(nested(50), limits)).toBe(JSON.stringify(nested(50)))
    expect(boundedJson(nested(51), limits)).toBeNull()
    // Side by side is not inside.
    const beside = Array.from({ length: 200 }, () => nested(49))
    expect(boundedJson(beside, limits)).toBe(JSON.stringify(beside))
  })

  it('gives up on what is nested too deep for JSON.stringify, rather than fail', () => {
    const levels = 200_000
    const value: unknown = JSON.parse(`${'['.repeat(levels)}${']'.repeat(levels)}`)
    expect(() => JSON.stringify(value)).toThrow(RangeError)
    expect(boundedJson(value, { bytes: 64 * 1024, depth: 128 })).toBeNull()
  })

  it('looks at nothing after the limit', () => {
    const read: number[] = []
    const items = new Proxy(
      Array.from({ length: 1_000 }, () => 'x'.repeat(10)),
      {
        get: (target, key, receiver) => {
          if (typeof key === 'string' && /^\d+$/.test(key)) {
            read.push(Number(key))
          }
          return Reflect.get(target, key, receiver)
        }
      }
    )
    // Seven of these fit, at thirteen bytes each.
    expect(boundedJson(items, { ...ROOMY, bytes: 100 })).toBeNull()
    expect(read).toEqual([0, 1, 2, 3, 4, 5, 6, 7])

    const visited: string[] = []
    const entries = Object.defineProperties(
      {},
      Object.fromEntries(
        ['a', 'b', 'c'].map((key) => [
          key,
          { enumerable: true, get: () => visited.push(key) && 'x'.repeat(40) }
        ])
      )
    )
    expect(boundedJson(entries, { ...ROOMY, bytes: 60 })).toBeNull()
    expect(visited).toEqual(['a', 'b'])
  })

  it('never writes out a text that cannot fit, as a value or as a name', () => {
    const stringify = vi.spyOn(JSON, 'stringify')
    const long = 'x'.repeat(5_000_000)
    const limits = { bytes: 100, depth: 10 }
    expect(boundedJson({ a: long }, limits)).toBeNull()
    expect(boundedJson({ [long]: 1 }, limits)).toBeNull()
    expect(boundedJson(long, limits)).toBeNull()
    const written = stringify.mock.calls.map(([value]) => value)
    expect(written).toEqual(['a'])
  })
})
