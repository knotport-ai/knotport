import { describe, expect, it, vi } from 'vitest'
import { compileKpUiBlock } from './compiler/kp-ui-block-compiler'
import { firstKpUiElement } from './compiler/kp-ui-first-element.test-fixture'
import { parseKpUiBlock } from './document/kp-ui-block-validation'
import { parseKpUiInlineText } from './document/kp-ui-inline-text'
import { readKpUiRows, readKpUiSeries } from './document/kp-ui-data-series'
import { parseKpUiTextParts } from './expression/kp-ui-text-parts'
import { KpUiMessageState } from './kp-ui-state'
import { createKpUiSubmission, parseKpUiSubmission, printKpUiSubmission } from './kp-ui-submission'

function stateOf(...sources: string[]): KpUiMessageState {
  const state = new KpUiMessageState()
  sources.forEach((source, index) => state.declare(index, compileKpUiBlock(source).state))
  return state
}

describe('kp-ui state', () => {
  it('works formulas out again when a value they read changes', () => {
    const state = stateOf('<State seats=10 price=12 total={seats * price} double={total * 2} />')
    const changed = vi.fn()
    state.subscribe(changed)
    const before = state.getReading()
    expect(before.get('double')).toBe(240)
    state.set({ seats: 20 })
    expect(changed).toHaveBeenCalledOnce()
    expect(state.getReading()).not.toBe(before)
    expect(state.getReading().get('double')).toBe(480)
    state.set({ seats: 20 })
    expect(changed).toHaveBeenCalledOnce()
  })

  it('never undoes what the reader set when more of the reply arrives', () => {
    const state = stateOf('<Slider bind="seats" value=5 />')
    expect(state.getReading().get('seats')).toBe(5)
    state.set({ seats: 9 })
    state.declare(0, compileKpUiBlock('<Slider bind="seats" value=5 /><State seats=7 />').state)
    expect(state.getReading().get('seats')).toBe(9)
  })

  it('prefers a State over a control default, across the blocks of one message', () => {
    const state = stateOf('<State seats=7 />', '<Slider bind="seats" value=5 min=1 />')
    expect(state.getReading().get('seats')).toBe(7)
    expect(
      stateOf('<Tabs bind="v"><Tab label="A" /><Tab label="B" /></Tabs>').getReading().get('v')
    ).toBe('A')
    expect(stateOf('<Toggle bind="on" value />').getReading().get('on')).toBe(true)
  })

  it('gives a formula that reaches itself no value, and a long chain a quick answer', () => {
    expect(stateOf('<State a={b + 1} b={a + 1} />').getReading().get('a')).toBeNull()
    const chain = Array.from({ length: 150 }, (_, index) =>
      index === 0 ? 'c0=1' : `c${index}={c${index - 1} + c${index - 1}}`
    )
    expect(
      stateOf(`<State ${chain.join(' ')} />`)
        .getReading()
        .get('c40')
    ).toBe(2 ** 40)
  })
})

describe('kp-ui submissions', () => {
  const send = { plan: 'team', seats: 30, note: '</kp-ui-submit><b>"hi"', tags: ['a', 'b'] }

  it('round-trips through the message the Bot reads', () => {
    const submission = createKpUiSubmission({
      action: 'apply_plan',
      label: 'Apply "Team" & <go>',
      block: 'b0',
      send
    })
    const message = submission ? printKpUiSubmission(submission) : ''
    expect(message.match(/<\/kp-ui-submit>/g)).toHaveLength(1)
    expect(parseKpUiSubmission(message)).toEqual(submission)
  })

  it('sends only plain values the button names, and nothing past the size limit', () => {
    const base = { action: 'go', label: 'Go', block: 'b0' }
    expect(createKpUiSubmission({ ...base, send: null })?.values).toEqual({})
    expect(createKpUiSubmission({ ...base, send: { a: { b: 1 }, c: null } })?.values).toEqual({
      c: null
    })
    expect(createKpUiSubmission({ ...base, send: { note: 'a'.repeat(5000) } })).toBeNull()
  })

  it.each([
    'Apply plan',
    '<kp-ui-submit action="go">{}</kp-ui-submit> and more',
    '<kp-ui-submit action="Go!">{}</kp-ui-submit>',
    '<kp-ui-submit action="go">{"a":{}}</kp-ui-submit>',
    '<kp-ui-submit action="go">{broken}</kp-ui-submit>'
  ])('reads %s as an ordinary message', (message) => {
    expect(parseKpUiSubmission(message)).toBeNull()
  })
})

describe('kp-ui data', () => {
  const scope = { get: () => null }

  it('reads a series from rows, records or a Markdown table', () => {
    const expected = [
      { label: 'Jan', value: 1200 },
      { label: 'Feb', value: 1500 }
    ]
    const sources = [
      '<Chart data={[["Jan", 1200], ["Feb", 1500]]} />',
      '<Chart x="month" y="runs" data={[{runs: 1200, month: "Jan"}, {runs: 1500, month: "Feb"}]} />',
      '<Chart x="Month" y="Runs">\n| Month | Other | Runs |\n|---|---|---|\n| Jan | 1 | 1,200 |\n| Feb | 2 | $1.5K |\n</Chart>'
    ]
    for (const source of sources) {
      expect(readKpUiSeries(firstKpUiElement(source), scope)).toEqual(expected)
    }
  })

  it('right-aligns numeric data and leaves out the row still arriving', () => {
    const table = firstKpUiElement('<Table columns="A,B" data={[["x", 1], ["y", 2]]} />')
    expect(readKpUiRows(table, scope).columns.map(({ align }) => align)).toEqual(['left', 'right'])
  })
})

describe('kp-ui inline text', () => {
  const read = (source: string) => parseKpUiInlineText(parseKpUiTextParts(source))

  it('reads emphasis around expressions', () => {
    expect(read('A **{plan} plan** and `code`')).toEqual([
      'A ',
      { mark: 'strong', c: [{ $: ['id', 'plan'] }, ' plan'] },
      ' and ',
      { mark: 'code', c: ['code'] }
    ])
    expect(read('snake_case_name and 2 * 3 * 4')).toEqual(['snake_case_name and 2 * 3 * 4'])
  })

  it('links only to a written-out web or mail address', () => {
    expect(read('[docs](https://example.com/a)')).toEqual([
      { href: 'https://example.com/a', c: ['docs'] }
    ])
    for (const source of ['[a](javascript:x)', '[a](file:///etc)', '[a](https://x.test/{note})']) {
      expect(JSON.stringify(read(source))).not.toContain('href')
    }
  })
})

describe('checking a block from another device', () => {
  const root = { id: 'b0', t: '#block' }
  const child = (extra: Readonly<Record<string, unknown>>) => ({
    root: { ...root, c: [{ id: 'b0.0', ...extra }] },
    state: []
  })

  it.each([
    ['a missing tree', {}],
    ['an unknown tag', child({ t: 'Script' })],
    ['an inherited tag name', child({ t: 'constructor' })],
    ['an unknown prop', child({ t: 'Text', p: { onClick: 'x' } })],
    ['a value outside its set', child({ t: 'Text', p: { tone: 'neon' } })],
    ['an unknown expression', child({ t: 'Text', p: { when: { $: ['new', 'Date'] } } })],
    [
      'a prototype key',
      child({ t: 'Text', p: { when: { $: ['mem', ['id', 'a'], 'constructor'] } } })
    ],
    ['a second root', child({ t: '#block' })],
    ['a bad cell name', { root, state: [['__a b', 'in', 1]] }]
  ])('refuses %s', (_name, value) => {
    expect(parseKpUiBlock(value)).toBeNull()
  })

  it('refuses a tree or an expression nested without end', () => {
    let tree: object = { id: 'x', t: 'Stack' }
    let expression: unknown = ['lit', 1]
    for (let index = 0; index < 5000; index++) {
      tree = { id: 'x', t: 'Stack', c: [tree] }
      expression = ['un', '-', expression]
    }
    expect(parseKpUiBlock({ root: { ...root, c: [tree] }, state: [] })).toBeNull()
    expect(parseKpUiBlock({ root, state: [['a', 'fx', expression]] })).toBeNull()
  })
})
