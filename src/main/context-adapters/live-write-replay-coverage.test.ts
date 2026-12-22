// Every write a live gate can stop must be one an approval can run: the gate names its own method and
// hands over its params. A gate that can't says so with null, and is listed here.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const METHODS = resolve(__dirname, '../runtime/rpc/methods')
/** Its bytes are uploaded by the calling process, so nothing could send them again later. */
const NOT_REPEATABLE = ['github.uploadAttachment']

const GATE_CALL =
  /enforce(?:GitHub|Linear|ArtifactPublish|NetworkPublish)Policy\(\s*(?:ctx|context),\s*(?:'(read|write)',\s*)?'([\w.]+)'/g

type WriteGate = { method: string; actionKind: string; call: string }

/** The text of the call starting at `start`, to its closing parenthesis. */
function callText(source: string, start: number): string {
  let depth = 0
  for (let at = source.indexOf('(', start); at < source.length; at++) {
    depth += source[at] === '(' ? 1 : source[at] === ')' ? -1 : 0
    if (depth === 0) {
      return source.slice(start, at + 1)
    }
  }
  throw new Error('Unclosed call')
}

function enclosingMethod(source: string, at: number): string {
  const names = [...source.slice(0, at).matchAll(/^\s*name: '([\w.]+)'/gm)]
  return names.at(-1)?.[1] ?? ''
}

function writeGates(): WriteGate[] {
  return readdirSync(METHODS, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .flatMap((file) => {
      const source = readFileSync(join(METHODS, file), 'utf8')
      return [...source.matchAll(GATE_CALL)].flatMap((match) =>
        match[1] === 'read'
          ? []
          : [
              {
                method: enclosingMethod(source, match.index),
                actionKind: match[2] ?? '',
                call: callText(source, match.index)
              }
            ]
      )
    })
}

describe('write gates and approvals', () => {
  const gates = writeGates()

  it('finds the gates', () => {
    expect(gates.length).toBeGreaterThan(30)
  })

  it('names the method it stands in, so approving runs that method', () => {
    expect(gates.filter((gate) => gate.method !== gate.actionKind)).toEqual([])
  })

  it('hands over the params an approval runs', () => {
    const silent = gates
      .filter((gate) => !/(?:params(?:, callerSessionId)?|\{ [\w, ]+ \})\s*\)$/.test(gate.call))
      .map((gate) => gate.method)
    expect(silent).toEqual(NOT_REPEATABLE)
  })

  it('names the Google method it stands in too', () => {
    for (const file of ['google-write.ts', 'google-files.ts']) {
      const source = readFileSync(join(METHODS, file), 'utf8')
      const kinds = [
        ...source.matchAll(/(?:actionKind: |'(?:read|write)', )'(google\.[\w.]+)'/g)
      ].map((match) => [enclosingMethod(source, match.index), match[1]])
      expect(kinds.length).toBeGreaterThan(5)
      expect(kinds.filter(([method, kind]) => method !== kind)).toEqual([])
    }
  })
})
