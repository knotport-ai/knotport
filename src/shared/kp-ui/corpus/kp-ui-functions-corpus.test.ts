import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isKpUiRecord, type KpUiRecord, type KpUiValue } from '../expression/kp-ui-expression'
import { evaluateKpUiExpression } from '../expression/kp-ui-expression-evaluator'
import { KP_UI_FUNCTIONS } from '../expression/kp-ui-expression-functions'
import { parseKpUiExpression } from '../expression/kp-ui-expression-parser'
import type { KpUiScope } from '../expression/kp-ui-scope'

type CorpusCase = {
  id: string
  expression: string
  expected: KpUiValue
  cells?: Record<string, KpUiValue>
  refused?: boolean
}

const corpus: { format: string; rules: string[]; cases: CorpusCase[] } = JSON.parse(
  readFileSync(join(import.meta.dirname, 'kp-ui-functions.corpus.json'), 'utf8')
)

function scopeOf(cells: Record<string, KpUiValue> = {}): KpUiScope {
  return { get: (name) => (Object.hasOwn(cells, name) ? (cells[name] ?? null) : null) }
}

/** The corpus is JSON, so a value is compared as the JSON it would be written as. */
function asJson(value: KpUiValue): unknown {
  const written: unknown = JSON.parse(JSON.stringify(value))
  return written
}

describe('the shared kp-ui function corpus', () => {
  it('names its format and the rules a port has to follow', () => {
    expect(corpus.format).toBe('kp-ui-corpus/functions@1')
    expect(corpus.rules.length).toBeGreaterThan(5)
    expect(new Set(corpus.cases.map(({ id }) => id)).size).toBe(corpus.cases.length)
  })

  it.each(corpus.cases.map((entry) => [entry.id, entry] as const))('%s', (_, entry) => {
    const expression = parseKpUiExpression(entry.expression)
    if (entry.refused) {
      expect(expression).toBeNull()
      return
    }
    expect(expression).not.toBeNull()
    const value = evaluateKpUiExpression(expression!, scopeOf(entry.cells))
    expect(asJson(value)).toEqual(entry.expected)
  })

  it('covers every function an expression can call', () => {
    const called = new Set(
      corpus.cases.flatMap(({ expression }) =>
        [...expression.matchAll(/([A-Za-z][A-Za-z0-9]*)\(/g)].map(([, name]) => name)
      )
    )
    expect([...KP_UI_FUNCTIONS.keys()].filter((name) => !called.has(name))).toEqual([])
    expect(KP_UI_FUNCTIONS.size).toBe(60)
  })

  it('returns plain JSON: no record has an inherited or prototype key', () => {
    const records: KpUiRecord[] = []
    const walk = (value: KpUiValue): void => {
      if (Array.isArray(value)) {
        value.forEach(walk)
      } else if (isKpUiRecord(value)) {
        records.push(value)
        Object.values(value).forEach(walk)
      }
    }
    for (const entry of corpus.cases) {
      const expression = parseKpUiExpression(entry.expression)
      if (expression) {
        walk(evaluateKpUiExpression(expression, scopeOf(entry.cells)))
      }
    }
    expect(records.length).toBeGreaterThan(20)
    for (const record of records) {
      expect(Object.getPrototypeOf(record)).toBe(Object.prototype)
      expect(Object.keys(record)).not.toContain('__proto__')
    }
  })
})
