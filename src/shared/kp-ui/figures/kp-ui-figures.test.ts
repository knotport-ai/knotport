import { describe, expect, it } from 'vitest'
import { compileKpUiBlock } from '../compiler/kp-ui-block-compiler'
import { firstKpUiElement } from '../compiler/kp-ui-first-element.test-fixture'
import { parseKpUiBlock } from '../document/kp-ui-block-validation'
import { readKpUiRepeats } from '../document/kp-ui-each'
import { kpUiPlainMath } from '../document/kp-ui-math'
import { kpUiToMarkdown } from '../document/kp-ui-markdown'
import { EMPTY_KP_UI_SCOPE } from '../expression/kp-ui-scope'
import { KP_UI_LIMITS } from '../kp-ui-limits'
import { KpUiMessageState } from '../kp-ui-state'
import { kpUiTicks, kpUiValueInterval, printKpUiTick } from './kp-ui-axis'
import { placeKpUiLabels } from './kp-ui-canvas-labels'
import { readKpUiDiff, tintKpUiCode } from './kp-ui-diff'
import { readKpUiDonut } from './kp-ui-donut'
import { layOutKpUiFlow, readKpUiFlow } from './kp-ui-flow'
import { readKpUiMatrix } from './kp-ui-matrix'
import { readKpUiPlot } from './kp-ui-plot'
import { readKpUiTimeline } from './kp-ui-timeline'

const none = EMPTY_KP_UI_SCOPE

describe('axes', () => {
  it('counts in steps people use and ends on a round value', () => {
    expect(kpUiTicks([0, 30], 6)).toEqual([0, 5, 10, 15, 20, 25, 30])
    expect(kpUiTicks([0, 0.3], 3)).toEqual([0, 0.1, 0.2, 0.3])
    expect(kpUiValueInterval([12, 187])).toEqual([0, 200])
    expect(kpUiValueInterval([])).toEqual([0, 1])
    expect(printKpUiTick(12000, '\u5143')).toBe('12,000 \u5143')
    expect(printKpUiTick(-2.5, '%')).toBe('-2.5%')
  })
})

describe('reading a figure', () => {
  it('takes points as pairs, records or bare values, and leaves out what is not a number', () => {
    const { series, y } = readKpUiPlot(
      firstKpUiElement(
        "<Plot series={[{ id: 'a', points: [[0, 1], ['x', 2], [2, 8]] }, { points: [3, { x: 1, y: 4 }] }]} />"
      ),
      none
    )
    expect(series.map(({ points }) => points)).toEqual([
      [
        [0, 1],
        [2, 8]
      ],
      [
        [0, 3],
        [1, 4]
      ]
    ])
    expect(series[0]?.tone).not.toBe(series[1]?.tone)
    expect(y).toEqual([0, 8])
  })

  it('names a colour only from the closed set', () => {
    const { series } = readKpUiPlot(
      firstKpUiElement("<Plot series={[{ tone: 'url(#x)', points: [1, 2] }]} />"),
      none
    )
    expect(series[0]?.tone).toBe('accent')
  })

  it('starts the names of an axis at 0, or at its own start when they fill it', () => {
    const named = (props: string) =>
      readKpUiPlot(
        firstKpUiElement(`<Plot ${props} series={[{ points: [1, 2] }]} />`),
        none
      ).xticks.map(({ at, label }) => [at, label])
    const names = "xlabels={['W1', 'W2', 'W3']}"
    const fromOne = [
      [1, 'W1'],
      [2, 'W2'],
      [3, 'W3']
    ]
    expect(named(names)).toEqual(fromOne.map(([at, label]) => [Number(at) - 1, label]))
    expect(named(`x={[1, 3]} ${names}`)).toEqual(fromOne)
    expect(named(`x={[1, 2]} ${names}`)).toEqual([
      [1, 'W2'],
      [2, 'W3']
    ])
  })

  it('shares a whole between parts, even one that adds up to nothing', () => {
    const shares = (parts: string) =>
      readKpUiDonut(firstKpUiElement(`<Donut parts={${parts}} />`), none).map(({ share }) => share)
    expect(shares("[{ id: 'a', value: 3 }, { id: 'b', value: 1 }]")).toEqual([0.75, 0.25])
    expect(shares("[{ id: 'a', value: 0 }, { id: 'b', value: -4 }]")).toEqual([0, 0])
  })

  it('places a flow in its lanes, inside the figure, and drops an edge to nowhere', () => {
    const data = readKpUiFlow(
      firstKpUiElement(`<Flow lanes={[{ id: 'l', label: 'L' }, { id: 'r', label: 'R' }]}
        nodes={[{ id: 'a', lane: 'l' }, { id: 'b', lane: 'r' }, { id: 'c', lane: 'nowhere' }]}
        edges={[{ from: 'a', to: 'b' }, { from: 'a', to: 'ghost' }]} active={['a-b']} />`),
      none
    )
    expect(data.edges).toMatchObject([{ id: 'a-b', active: true }])
    const { width, height, boxes } = layOutKpUiFlow(data)
    expect([...boxes.keys()].toSorted()).toEqual(['a', 'b', 'c'])
    for (const { x, y, w, h } of boxes.values()) {
      expect(x >= 0 && y >= 0 && x + w <= width && y + h <= height).toBe(true)
    }
    expect(boxes.get('a')!.x).toBeLessThan(boxes.get('b')!.x)
  })

  it('turns a chain too long for one line into rows', () => {
    const nodes = Array.from({ length: 6 }, (_, index) => `{ id: 'n${index}' }`)
    const edges = Array.from({ length: 5 }, (_, i) => `{ from: 'n${i}', to: 'n${i + 1}' }`)
    const { boxes } = layOutKpUiFlow(
      readKpUiFlow(
        firstKpUiElement(`<Flow nodes={[${nodes.join()}]} edges={[${edges.join()}]} />`),
        none
      )
    )
    expect(new Set([...boxes.values()].map(({ y }) => y)).size).toBe(6)
  })

  it('reads a cell by position or by column, in any word for its state', () => {
    const { rows } = readKpUiMatrix(
      firstKpUiElement(`<Matrix cols={[{ id: 'mac', label: 'Mac' }, 'Web']}
        rows={[{ label: 'A', cells: ['done', 'failed'] }, { label: 'B', cells: { mac: 'v2' } }]} />`),
      none
    )
    expect(rows.map(({ cells }) => cells.map(({ status, text }) => status ?? text))).toEqual([
      ['ok', 'bad'],
      ['v2', 'na']
    ])
  })

  it('counts a plan in days after its start, whether given numbers or dates', () => {
    const { tracks, today } = readKpUiTimeline(
      firstKpUiElement(`<Timeline start="2026-02-20" today="2026-02-25"
        tracks={[{ id: 'a', label: 'A', from: 0, to: 14, done: 3 }, { label: 'B', from: 'soon', to: 3 }]} />`),
      none
    )
    expect(today).toBe(5)
    expect(tracks).toMatchObject([{ id: 'a', to: 14, end: '3/6', done: 1 }])
  })
})

describe('a diff', () => {
  it('numbers the new lines and puts a comment under its line', () => {
    const lines = readKpUiDiff('\n const a = 1\n-old()\n+next()\n>> Ana: why?\n', 7)
    expect(lines).toEqual([
      { kind: 'same', number: '7', text: 'const a = 1' },
      { kind: 'removed', number: '', text: 'old()' },
      { kind: 'added', number: '8', text: 'next()' },
      { kind: 'note', who: 'Ana', text: 'why?' }
    ])
  })

  it('follows hunk headers and takes off the indentation of its tag', () => {
    expect(readKpUiDiff('--- a/x\n+++ b/x\n@@ -1 +40,2 @@\n+a', 1)).toEqual([
      { kind: 'added', number: '40', text: 'a' }
    ])
    expect(readKpUiDiff('    a\n   -b\n   +c', 1).map(({ kind }) => kind)).toEqual([
      'same',
      'removed',
      'added'
    ])
  })

  it('tints code without changing a character of it', () => {
    const code = 'const url = `x${"<b>"}` // 12 is(fine)'
    expect(
      tintKpUiCode(code)
        .map(({ text }) => text)
        .join('')
    ).toBe(code)
  })
})

describe('labels and formulas', () => {
  it('moves a label off a handle and off the label before it', () => {
    const label = { x: 50, y: 50, w: 40, h: 14 }
    const [first = 0, second = 0] = placeKpUiLabels(
      [label, label],
      [{ x: 45, y: 45, w: 20, h: 20 }],
      200
    )
    expect(first).not.toBe(0)
    expect(second).not.toBe(first)
    expect(placeKpUiLabels([label], [], 200)).toEqual([0])
  })

  it('reads subscripts, powers and which letters are variables', () => {
    expect(kpUiPlainMath('v_0 cos θ + gt^2').map(({ kind, text }) => `${kind}:${text}`)).toEqual([
      'letter:v',
      'sub:0',
      'text: ',
      'text:cos',
      'text: ',
      'letter:θ',
      'text: + ',
      'letter:gt',
      'sup:2'
    ])
  })
})

describe('repeating with Each', () => {
  it('gives each item its name and position, and caps what a message can repeat', () => {
    const state = new KpUiMessageState()
    state.declare(0, [])
    const scope = state.getReading()
    const each = firstKpUiElement("<Each of={['a', 'b']} as=\"it\"><Text>{it}{i}</Text></Each>")
    expect(
      readKpUiRepeats(each, scope).map((one) => [one.scope.get('it'), one.scope.get('i')])
    ).toEqual([
      ['a', 0],
      ['b', 1]
    ])
    const inner = Array.from({ length: 30 }, () => '<Text>{i}</Text>').join('')
    const large = firstKpUiElement(`<Each of={range(1, 500)}>${inner}</Each>`)
    expect(readKpUiRepeats(large, scope).length).toBeLessThanOrEqual(
      KP_UI_LIMITS.repeatedElements / 30
    )
  })
})

describe('what a drawing says in Markdown', () => {
  it('has a line for each figure, and none that a value could turn into a link', () => {
    const source = `<Plot label="Cost" series={[{ label: '[x](https://e.x)', points: [[0, 1], [1, 5]] }]} />
      <Flow nodes={[{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]} edges={[{ from: 'a', to: 'b' }]} />
      <Matrix cols={['Mac']} rows={[{ label: 'Build', cells: ['ok'] }]} />
      <Canvas label="A circle"><Circle x=1 y=1 r=4 /></Canvas><If test={false}>Hidden</If>`
    const text = kpUiToMarkdown(compileKpUiBlock(source).root)
    expect(text).toContain('1 \u2192 5')
    expect(text).toContain('- A \u2192 B')
    expect(text).toContain('| Build | \u2713 |')
    expect(text).toContain('_A circle_')
    expect(text).not.toContain('Hidden')
    expect(text).not.toContain('](')
  })
})

describe('checking a drawing from another device', () => {
  const source = '<Let f={(x) => x * 2} /><Canvas><Handle x={f(1)} y=0 set={{ a: px }} /></Canvas>'

  it('accepts what the compiler makes, formulas included', () => {
    const block = compileKpUiBlock(source)
    expect(parseKpUiBlock(JSON.parse(JSON.stringify(block)))).toEqual(block)
  })

  it('refuses a formula with names that are not names, or a prop that is not one', () => {
    const root = { id: 'b0', t: '#block' }
    const fn = (names: unknown) => ({
      root,
      state: [['f', 'fx', ['fn', names, ['lit', 1]]]]
    })
    expect(parseKpUiBlock(fn(['x']))).not.toBeNull()
    expect(parseKpUiBlock(fn(['x y']))).toBeNull()
    expect(parseKpUiBlock(fn(Array(9).fill('x')))).toBeNull()
    const canvas = (p: unknown) => ({
      root: { ...root, c: [{ id: 'b0.0', t: 'Canvas', p }] },
      state: []
    })
    expect(parseKpUiBlock(canvas({ height: 200 }))).not.toBeNull()
    expect(parseKpUiBlock(canvas({ style: 'x' }))).toBeNull()
  })
})
