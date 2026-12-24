import { describe, expect, it } from 'vitest'
import { compileKpUiBlock } from '../compiler/kp-ui-block-compiler'
import { KP_UI_LIMITS } from '../kp-ui-limits'
import { KpUiMessageState } from '../kp-ui-state'
import type { KpUiExpression, KpUiValue } from './kp-ui-expression'
import { evaluateKpUiExpression } from './kp-ui-expression-evaluator'
import { parseKpUiExpression } from './kp-ui-expression-parser'
import type { KpUiScope } from './kp-ui-scope'

const ROWS: KpUiValue = [
  { name: 'Tea', price: 3, tags: ['hot'] },
  { name: 'Coffee', price: 5, tags: [] },
  { name: 'Juice', price: 4, tags: ['cold', 'sweet'] }
]
const plain: KpUiScope = { get: (name) => (name === 'rows' ? ROWS : null) }

function evaluate(source: string, scope: KpUiScope = plain): KpUiValue {
  const expression = parseKpUiExpression(source)
  return expression ? evaluateKpUiExpression(expression, scope) : null
}

function reading(source: string): KpUiScope {
  const state = new KpUiMessageState()
  state.declare(0, compileKpUiBlock(source).state)
  return state.getReading()
}

describe('list expressions', () => {
  it.each<[string, KpUiValue]>([
    ['map(rows, r => r.price * 2)', [6, 10, 8]],
    ['map(rows, (r, i) => i)', [0, 1, 2]],
    ['map(filter(rows, r => len(r.tags) > 0), r => r.name)', ['Tea', 'Juice']],
    ['find(rows, r => r.price == 5).name', 'Coffee'],
    ['count(rows, r => r.price > 3)', 2],
    ['sum(rows, r => r.price)', 12],
    ['max(rows, r => r.price)', 5],
    ['map(sort(rows, r => r.price), r => r.name)', ['Tea', 'Juice', 'Coffee']],
    ['some(rows, r => r.price > 9)', false],
    ['range(0, 1, 0.25)', [0, 0.25, 0.5, 0.75, 1]],
    ['toggle(["a", "b"], "a")', ['b']],
    ['join(map(rows, r => r.name), " / ")', 'Tea / Coffee / Juice'],
    ['round(sin(PI / 2) + atan2(0, 1), 3)', 1],
    ['date("2026-02-27", 2, "M/D")', '3/1'],
    ['fixed(3.14159, 2) + " · " + num(1234.5)', '3.14 · 1,235']
  ])('%s', (source, expected) => {
    expect(evaluate(source)).toEqual(expected)
  })

  it.each<[string, KpUiValue]>([
    ['rows.map(r => r.price)', [3, 5, 4]],
    ['rows.filter(r => r.price > 3).length', 2],
    ['rows.find(r => r.price == 4).name', 'Juice'],
    ['[1, 2].includes(2)', true],
    ['(2 / 3).toFixed(2)', '0.67'],
    ['Math.round(Math.PI)', 3]
  ])('reads the habit %s as the closed function it means', (source, expected) => {
    expect(evaluate(source)).toEqual(expected)
  })

  it.each([
    'rows.constructor("x")',
    'rows.at(0)',
    'rows.map.call(rows)',
    'Math.constructor',
    '(x => x)(1)',
    'map(rows, r => { return r })',
    'map(rows, function (r) { return r })',
    'map(rows, r => r = 1)',
    '`${rows}`',
    'new Date()',
    '(a, b, c, d, e, f, g, h, i) => a'
  ])('refuses %s', (source) => {
    expect(parseKpUiExpression(source)).toBeNull()
  })

  it('reaches nothing of the host through a name, a function or a formula', () => {
    for (const name of ['window', 'fetch', 'globalThis', 'eval', 'toString', 'hasOwnProperty']) {
      expect(evaluate(name)).toBeNull()
      expect(evaluate(`${name}(1)`)).toBeNull()
      expect(evaluate(`map(rows, ${name})`)).toBeNull()
    }
    expect(evaluate('Math.random()')).toBeNull()
  })
})

describe('formulas that take arguments', () => {
  it('see the cells and each other, and never the names of the list they are called from', () => {
    const scope = reading(`
      <State base={10} n={1} />
      <Let add={(a, b) => a + b + base} twice={x => add(x, x)} leak={() => n} />
      <Let out={twice(3)} list={map([5], n => leak())} />`)
    expect(scope.get('out')).toBe(16)
    expect(scope.get('list')).toEqual([1])
  })

  it('has no value of its own, and ends when it only calls itself', () => {
    const scope = reading(
      '<Let f={x => f(x)} g={x => h(x)} h={x => g(x)} a={f(1)} b={g(1)} c={f} />'
    )
    expect([scope.get('a'), scope.get('b'), scope.get('c')]).toEqual([null, null, null])
  })
})

describe('the budget a whole message shares', () => {
  it('stops nested lists that would run for minutes', () => {
    const started = performance.now()
    const scope = reading(
      '<Let l={range(1, 500)} n={sum(map(l, a => sum(map(l, b => sum(map(l, c => a * b * c))))))} />'
    )
    scope.get('n')
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('is spent by all cells together, and starts again when a cell changes', () => {
    const cells = Array.from(
      { length: 40 },
      (_, index) => `c${index}={count(l, x => x * k + ${index} > 0)}`
    )
    const state = new KpUiMessageState()
    state.declare(
      0,
      compileKpUiBlock(`<State k={1} /><Let l={range(1, 500)} ${cells.join(' ')} />`).state
    )
    const all = (): KpUiValue[] => cells.map((_, index) => state.getReading().get(`c${index}`))
    all()
    expect(state.getReading().budget?.steps ?? 0).toBeLessThan(KP_UI_LIMITS.blockSteps * 0.8)
    // What was worked out is kept, so drawing again costs nothing.
    const left = state.getReading().budget?.steps
    all()
    expect(state.getReading().budget?.steps).toBe(left)
    state.set({ k: 2 })
    expect(state.getReading().budget?.steps).toBe(KP_UI_LIMITS.blockSteps)
  })

  it('bounds a tree from another device that nests as deep as it likes', () => {
    let deep: KpUiExpression = ['lit', 1]
    for (let index = 0; index < 20_000; index++) {
      deep = [
        'call',
        'map',
        [
          ['arr', [['lit', 1]]],
          ['fn', ['x'], deep]
        ]
      ]
    }
    expect(() => evaluateKpUiExpression(deep, reading('<State a=1 />'))).not.toThrow()
  })
})
