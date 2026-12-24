import { afterEach, describe, expect, it, vi } from 'vitest'
import { KP_UI_LIMITS } from '../kp-ui-limits'
import type { KpUiExpression, KpUiValue } from './kp-ui-expression'
import { evaluateKpUiExpression } from './kp-ui-expression-evaluator'
import { parseKpUiExpression } from './kp-ui-expression-parser'
import { formatKpUiNumber } from './kp-ui-number-format'
import { parseKpUiTextParts, printKpUiTextPart } from './kp-ui-text-parts'

const cells: Record<string, KpUiValue> = {
  seats: 18,
  plan: 'team',
  annual: true,
  rows: [
    ['Starter', 12],
    ['Team', 24]
  ]
}
const scope = { get: (name: string) => (Object.hasOwn(cells, name) ? (cells[name] ?? null) : null) }

function run(source: string): KpUiValue {
  const expression = parseKpUiExpression(source)
  return expression && evaluateKpUiExpression(expression, scope)
}

afterEach(() => vi.unstubAllGlobals())

describe('kp-ui expressions', () => {
  it.each<[string, KpUiValue]>([
    ['1 + 2 * 3', 7],
    ['(1 + 2) * 3', 9],
    ['2 ** 3 ** 2', 512],
    ['-seats + 20', 2],
    ['plan == "team" ? 24 : 12', 24],
    ['seats > 10 && annual', true],
    ['missing ?? "none"', 'none'],
    ['missing || seats', 18],
    ['"Seats: " + seats', 'Seats: 18'],
    ['fmt(seats * 1200, "usd")', '$21,600'],
    ['sum(col(rows, 1))', 36],
    ['where(rows, 0, "Team")[0][1]', 24],
    ['{starter: 12, team: 24}[plan]', 24],
    ['pick({team: 24}, "scale", 0)', 0],
    ['round(10 / 3, 2)', 3.33],
    ['clamp(seats, 1, 10)', 10],
    ['if(annual, "year", "month")', 'year'],
    ['len(rows) + rows.length', 4],
    ['contains("Team plan", "team")', true],
    ['"b" > "a"', true]
  ])('%s', (source, expected) => {
    expect(run(source)).toEqual(expected)
  })

  it.each(['1 / 0', '0 / 0', '10 ** 400', '"a" * 2', 'seats - plan', 'rows + 1', 'min()'])(
    '%s has no value rather than NaN or Infinity',
    (source) => expect(run(source)).toBeNull()
  )

  it.each([
    'constructor.constructor("return 1")()',
    '"".constructor.constructor("alert(1)")()',
    'rows.__proto__',
    '{}.constructor',
    '{__proto__: {admin: true}}.admin',
    '{"__proto__": 1}',
    'plan["constructor"]',
    '{a: 1}["__proto__"]',
    '{a: 1}["con" + "structor"]',
    '{a: 1}.toString',
    'rows.map',
    'rows["push"]',
    'window',
    'globalThis.process',
    'document.cookie',
    'process.env',
    'eval("1")',
    'Function("return 1")()',
    'fetch("https://example.com")',
    'navigator.clipboard',
    'import("fs")',
    'require("fs")',
    'hasOwnProperty("a")',
    'toString()',
    '(() => 1)()',
    'seats = 1',
    'seats++',
    'seats; 1',
    'new Date()',
    '`${seats}`',
    'this'
  ])('%s reaches nothing', (source) => {
    expect(run(source)).toBeNull()
  })

  it('never touches a global, whatever a cell or function is called', () => {
    const reached = vi.fn()
    for (const name of ['fetch', 'eval', 'alert', 'open']) {
      vi.stubGlobal(name, reached)
      run(`${name}("x")`)
      run(`window.${name}("x")`)
    }
    expect(reached).not.toHaveBeenCalled()
    expect(Object.hasOwn(Object.prototype, 'admin')).toBe(false)
  })

  it('does not run an unsafe key in a tree that skipped the parser', () => {
    const member: KpUiExpression = ['mem', ['obj', [['a', ['lit', 1]]]], 'constructor']
    const record: KpUiExpression = ['mem', ['obj', [['__proto__', ['lit', 1]]]], '__proto__']
    expect(evaluateKpUiExpression(member, scope)).toBeNull()
    expect(evaluateKpUiExpression(record, scope)).toBeNull()
  })

  it('refuses source past its size, nesting and node limits', () => {
    expect(parseKpUiExpression(`${'('.repeat(200)}1${')'.repeat(200)}`)).toBeNull()
    expect(parseKpUiExpression(`${'!'.repeat(200)}1`)).toBeNull()
    expect(parseKpUiExpression(`${'-'.repeat(1999)}1`)).toBeNull()
    expect(parseKpUiExpression(Array(KP_UI_LIMITS.expressionNodes).fill('1').join('+'))).toBeNull()
    expect(parseKpUiExpression(`"${'a'.repeat(KP_UI_LIMITS.expressionChars)}"`)).toBeNull()
    expect(parseKpUiExpression('')).toBeNull()
  })

  it('stops when its steps are spent and survives a tree of any depth', () => {
    let deep: KpUiExpression = ['lit', 1]
    for (let index = 0; index < 50_000; index++) {
      deep = ['un', '-', deep]
    }
    expect(evaluateKpUiExpression(deep, scope)).toBeNull()

    const get = vi.fn(() => 1)
    let wide: KpUiExpression = ['id', 'a']
    for (let index = 0; index < 30; index++) {
      wide = ['bin', '+', wide, wide]
    }
    expect(evaluateKpUiExpression(wide, { get })).toBeNull()
    expect(get.mock.calls.length).toBeLessThanOrEqual(KP_UI_LIMITS.evaluationSteps)
  })
})

describe('formatKpUiNumber', () => {
  it.each<[number, string | undefined, string]>([
    [1234567, undefined, '1,234,567'],
    [2.345, undefined, '2.3'],
    [-1234.5, 'usd2', '-$1,234.50'],
    [-0.2, 'usd', '$0'],
    [0.256, 'pct', '26%'],
    [0.2561, 'pct1', '25.6%'],
    [999, 'compact', '999'],
    [1500, 'compact', '1.5K'],
    [999_960, 'compact', '1.0M'],
    [2.5e9, 'compact', '2.5B'],
    [3.14159, '0.00', '3.14'],
    [1e21, undefined, '\u2014'],
    [Number.NaN, 'usd', '\u2014']
  ])('%d as %s', (value, style, expected) => {
    expect(formatKpUiNumber(value, style)).toBe(expected)
  })
})

describe('kp-ui text', () => {
  const print = (source: string): string =>
    parseKpUiTextParts(source)
      .map((part) => printKpUiTextPart(part, scope))
      .join('')

  it('fills in expressions and keeps other braces as written', () => {
    expect(print('{seats} seats on {upper(plan)}')).toBe('18 seats on TEAM')
    expect(print('\\{seats} and \\<b>')).toBe('{seats} and <b>')
    expect(print('an open { brace')).toBe('an open { brace')
    expect(print('{seats +}')).toBe('\u2014')
    expect(print('a{/* a note */}b')).toBe('ab')
  })
})
