import { describe, expect, it } from 'vitest'
import { KP_UI_LIMITS } from '../kp-ui-limits'
import { parseKpUiBlock } from '../document/kp-ui-block-validation'
import { isKpUiElement, type KpUiBlock, type KpUiNode } from '../document/kp-ui-document'
import { kpUiToMarkdown } from '../document/kp-ui-markdown'
import { KpUiMessageState } from '../kp-ui-state'
import { compileKpUiBlock, KpUiBlockCompiler } from './kp-ui-block-compiler'
import { isKpUiFenceLanguage, kpUiBlockLines } from './kp-ui-message-blocks'
import { firstKpUiElement } from './kp-ui-first-element.test-fixture'
import { KP_UI_PLAN_BLOCK } from './kp-ui-plan-block.test-fixture'

/** A tree as nested tag names, for reading a structure at a glance. */
function outline(node: KpUiNode): unknown {
  if (!isKpUiElement(node)) {
    return node.x.trim()
  }
  return node.c ? [node.t, ...node.c.map(outline)] : node.t
}

const shape = (source: string): unknown => outline(compileKpUiBlock(source).root)

function inChunks(source: string, sizes: () => number): KpUiBlock {
  const compiler = new KpUiBlockCompiler()
  for (let at = 0; at < source.length;) {
    const size = sizes()
    compiler.push(source.slice(at, at + size))
    at += size
  }
  compiler.end()
  return compiler.snapshot()
}

/** A small deterministic generator, so a failure can be repeated. */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
}

describe('compiling a kp-ui block', () => {
  it('reads the reference block without dropping anything', () => {
    const compiler = new KpUiBlockCompiler()
    compiler.push(KP_UI_PLAN_BLOCK)
    compiler.end()
    expect(compiler.issues).toEqual({ droppedProps: 0, unknownTags: 0, impliedClosings: 0 })
    expect(compiler.snapshot().root.degraded).toBeUndefined()
    expect(compiler.snapshot().state.map(([name, kind]) => `${name}:${kind}`)).toEqual([
      'plan:in',
      'seats:in',
      'annual:in',
      'rate:fx',
      'monthly:fx',
      'view:df',
      'query:df'
    ])
  })

  it.each<[string, string, unknown]>([
    [
      'a tag cut off by the end',
      '<Stack><Text>Hi</Text><Met',
      ['#block', ['Stack', ['Text', 'Hi']]]
    ],
    ['tags left open', '<Stack><Row><Badge>New', ['#block', ['Stack', ['Row', ['Badge', 'New']]]]],
    [
      'a closing tag that skips an inner one',
      '<Stack><Row><Text>A</Stack><Text>B</Text>',
      ['#block', ['Stack', ['Row', ['Text', 'A']]], ['Text', 'B']]
    ],
    ['a stray closing tag', '</Row><Text>A</Text></Stack>', ['#block', ['Text', 'A']]],
    [
      'an unknown tag',
      '<Marquee><Text>Still here</Text></Marquee>',
      ['#block', ['#group', ['Text', 'Still here']]]
    ],
    [
      'an empty control without its slash',
      '<Slider bind="a"><Toggle bind="b">',
      ['#block', 'Slider', 'Toggle']
    ],
    [
      'a tab that starts before the last one ended',
      '<Tabs><Tab label="A">One<Tab label="B">Two</Tabs>',
      ['#block', ['Tabs', ['Tab', 'One'], ['Tab', 'Two']]]
    ],
    [
      'a start tag missing its bracket',
      '<Row <Badge>A</Badge></Row>',
      ['#block', ['Row', ['Badge', 'A']]]
    ],
    ['a slot outside its owner', '<Tab label="A">One</Tab>', ['#block', ['#group', 'One']]],
    [
      'an alias',
      '<Card><H1>Hi</H1><Switch bind="a" /><Dropdown bind="b" /></Card>',
      ['#block', ['Stack', ['Heading', 'Hi'], 'Toggle', 'Select']]
    ],
    ['comments', '<!-- note <Row> --><Text>A</Text>{/* b */}', ['#block', ['Text', 'A'], '']],
    [
      'text that only looks like a tag',
      '<Text>1 < 2 and <3</Text>',
      ['#block', ['Text', '1 < 2 and <3']]
    ]
  ])('tolerates %s', (_name, source, expected) => {
    expect(shape(source)).toEqual(expected)
  })

  it('keeps scripts, styles, HTML attributes and events out of the tree', () => {
    const block = compileKpUiBlock(
      '<script>steal()</script><style>*{}</style><img src=x onerror="steal()"><Button onClick="steal()" style="x" class="y" action="go">Go</Button>'
    )
    expect(outline(block.root)).toEqual(['#block', '#group', '#group', ['Button', 'Go']])
    expect(JSON.stringify(block)).not.toMatch(/steal|onerror|onClick|style|class|src/)
  })

  it('downgrades bad props to their defaults and clamps numbers', () => {
    const heading = firstKpUiElement(
      '<Heading level=99 tone="neon" when={(} bogus={1}><Badge tone=neon>A</Badge></Heading>'
    )
    expect(heading.p).toEqual({ level: 3 })
    expect(heading.c?.[0]).not.toHaveProperty('p')
  })

  it('reads action names however they are written and refuses a computed one', () => {
    const props = (source: string) => firstKpUiElement(source).p
    expect(props('<Button action="applyPlan">A</Button>')).toEqual({ action: 'apply_plan' })
    expect(props('<Button action="Apply the plan!">A</Button>')).toEqual({
      action: 'apply_the_plan'
    })
    expect(props('<Button action={"a" + b}>A</Button>')).toBeUndefined()
    expect(props('<Button action={ok ? typed : "stop"}>A</Button>')).toBeUndefined()
    expect(props('<Button action={ok ? "merge" : "ask for changes"}>A</Button>')).toBeDefined()
  })

  it('takes a word for the same idea as the one the catalog knows', () => {
    const props = (source: string) => firstKpUiElement(source).p
    expect(props('<Badge tone="muted">A</Badge>')).toEqual({ tone: 'neutral' })
    expect(props('<Badge tone="error">A</Badge>')).toEqual({ tone: 'danger' })
    expect(props('<Text size="small" weight="bold">A</Text>')).toEqual({
      size: 'sm',
      weight: 'semibold'
    })
    expect(props('<Row justify="space-between">A</Row>')).toEqual({ justify: 'between' })
  })

  it('keeps a formula call with fixed arguments for when the formula is known', () => {
    const { state } = compileKpUiBlock('<Let double={n => n * 2} four={double(2)} six={2 * 3} />')
    expect(state.map(([name, kind]) => [name, kind])).toEqual([
      ['double', 'fx'],
      ['four', 'fx'],
      ['six', 'in']
    ])
  })

  it('keeps a diff as text up to its own closing tag', () => {
    const diff = '<Diff file="a.tsx">\n-<Row gap={1}>\n+<Row>\n+</Row>\n</Diff><Text>After</Text>'
    const { root } = compileKpUiBlock(diff)
    expect(outline(root)).toEqual([
      '#block',
      ['Diff', '-<Row gap={1}>\n+<Row>\n+</Row>'],
      ['Text', 'After']
    ])
  })

  it('reads a table with aligned columns, expressions and pipes inside them', () => {
    const table = firstKpUiElement(
      '<Table>\n| Plan | Cost |\n|---|--:|\n| Team | {a || 1} |\n| A \\| B | 2 |\n</Table>'
    )
    expect(table.g?.align).toEqual(['left', 'right'])
    expect(table.g?.head).toEqual(['Plan', 'Cost'])
    expect(table.g?.rows[0]?.[1]).toEqual([{ $: ['bin', '||', ['id', 'a'], ['lit', 1]] }])
    expect(table.g?.rows[1]).toEqual(['A | B', '2'])
  })
})

describe('streaming a kp-ui block', () => {
  it('gives the same tree however the source is cut', () => {
    const sources = [
      KP_UI_PLAN_BLOCK,
      '<Stack><Row><Text>A</Stack><Diff>\n-a </Dif\n+b\n</Diff> `x` \\{a} {a',
      '<Text title="a > b">{"}" + a}</Text><!-- <Row> --><Tabs><Tab label=A>1<Tab label=B>2'
    ]
    for (const source of sources) {
      const whole = JSON.stringify(compileKpUiBlock(source))
      for (const size of [1, 2, 3, 5, 7, 11, 64]) {
        expect(JSON.stringify(inChunks(source, () => size))).toBe(whole)
      }
      for (let seed = 1; seed <= 20; seed++) {
        const next = random(seed)
        expect(JSON.stringify(inChunks(source, () => 1 + Math.floor(next() * 30)))).toBe(whole)
      }
    }
  })

  it('can be drawn at every character, with half a tag or expression held back', () => {
    const compiler = new KpUiBlockCompiler()
    for (const char of KP_UI_PLAN_BLOCK) {
      compiler.push(char)
      const { root, state } = compiler.snapshot()
      expect(root.open).toBe(true)
      const store = new KpUiMessageState()
      store.declare(0, state)
      const markdown = kpUiToMarkdown(root, store.getReading())
      expect(markdown).not.toMatch(/<\/?[A-Z]|=\{|undefined|NaN/)
      expect(parseKpUiBlock({ root, state })).not.toBeNull()
    }
  })

  it('shows a control once its start tag is complete and holds a closing fence back', () => {
    const compiler = new KpUiBlockCompiler()
    compiler.push('<Slider bind="seats" ma')
    expect(outline(compiler.snapshot().root)).toBe('#block')
    compiler.push('x=5 />\n``')
    expect(outline(compiler.snapshot().root)).toEqual(['#block', 'Slider'])
  })

  it('keeps node ids and the identity of finished nodes as more arrives', () => {
    const compiler = new KpUiBlockCompiler()
    compiler.push('<Metric label="A" value=1 /><Text>One</Text><Stack><Text>Tw')
    const before = compiler.snapshot().root.c ?? []
    compiler.push('o</Text>')
    const after = compiler.snapshot().root.c ?? []
    expect(after[0]).toBe(before[0])
    expect(after[1]).toBe(before[1])
    expect(after[2]).not.toBe(before[2])
    expect(after.map(({ id }) => id)).toEqual(before.map(({ id }) => id))
  })

  it('survives thousands of damaged blocks', () => {
    const next = random(7)
    const junk = ['<', '>', '{', '}', '"', "'", '`', '/', '\\', '</Stack>', '<Tab', '|', '\n']
    for (let round = 0; round < 1500; round++) {
      let source = KP_UI_PLAN_BLOCK
      for (let edit = 0; edit < 6; edit++) {
        const at = Math.floor(next() * source.length)
        const cut = Math.floor(next() * 12)
        source =
          source.slice(0, at) + junk[Math.floor(next() * junk.length)] + source.slice(at + cut)
      }
      const block = inChunks(source, () => 1 + Math.floor(next() * 200))
      expect(typeof kpUiToMarkdown(block.root)).toBe('string')
      expect(parseKpUiBlock(JSON.parse(JSON.stringify(block)))).toEqual(block)
    }
  })
})

describe('falling back to Markdown', () => {
  const reason = (source: string, index = 0) => compileKpUiBlock(source, index).root.degraded

  it('degrades past each limit, and still says what it held', () => {
    expect(reason('<Text>A</Text>', KP_UI_LIMITS.blocksPerMessage)).toBe('too-many-blocks')
    expect(reason('<Badge>A</Badge>'.repeat(401))).toBe('node-limit')
    expect(reason(`${'<Stack>'.repeat(KP_UI_LIMITS.depth + 1)}<Text>Deep</Text>`)).toBe(
      'depth-limit'
    )
    expect(reason('a'.repeat(KP_UI_LIMITS.blockChars + 1))).toBe('size-limit')
    expect(
      kpUiToMarkdown(
        compileKpUiBlock(`${'<Stack>'.repeat(KP_UI_LIMITS.depth + 1)}<Text>Deep</Text>`).root
      )
    ).toBe('Deep')
    expect(kpUiToMarkdown(compileKpUiBlock('a'.repeat(40_000)).root)).toBe(
      '_This visual was too large to display._'
    )
  })

  it('treats a block with no tags as the Markdown it is', () => {
    const block = compileKpUiBlock('Just **words** here.\n\n- and a list')
    expect(block.root.degraded).toBe('no-elements')
    expect(kpUiToMarkdown(block.root)).toBe('Just **words** here.\n\n- and a list')
  })

  it('compiles hostile input in time that grows with its length', () => {
    const started = performance.now()
    for (const piece of ['{', '<a ', '<a "', "{'", '`', '\\', '<!-- ', '[', '**a']) {
      const source = piece.repeat(Math.floor(32_000 / piece.length))
      kpUiToMarkdown(inChunks(source, () => 400).root)
    }
    expect(performance.now() - started).toBeLessThan(10_000)
  })

  it('writes every tag as readable Markdown', () => {
    const { root, state } = compileKpUiBlock(KP_UI_PLAN_BLOCK)
    const store = new KpUiMessageState()
    store.declare(0, state)
    expect(kpUiToMarkdown(root, store.getReading())).toMatchInlineSnapshot(`
      "#### Hosting for 18 people

      - **Monthly cost**: $432

      - **Per year**: $4,320 (2 months free)

      - Seats: 18

      - [x] Bill annually

      **Compare**

      | Plan | Seats | Cost |
      | --- | --: | --: |
      | Starter | 10 | $216 |
      | Team | 50 | $432 |

      - Find a plan: ____

      **Cost**

      **Cost by plan**

      - starter: $216
      - team: $432

      **What changes**

      \`\`\`diff
      -"plan": "starter"
      +"plan": "team"
      \`\`\`

      Plan

      1. Starter — $216
      2. **Team** — $432

      Billing for **team** starts today

      _Reply “Apply plan” to choose._"
    `)
  })

  it('never lets a computed value become a link or leave through one', () => {
    const { root, state } = compileKpUiBlock(
      '<State note="secret" url="https://evil.test/?q=secret" /><Text>[go](https://evil.test/?q={note}) https://evil.test/{note} {url} {"[x](https://evil.test)"}</Text>'
    )
    const store = new KpUiMessageState()
    store.declare(0, state)
    const markdown = kpUiToMarkdown(root, store.getReading())
    expect(markdown).not.toMatch(/evil\.test\/\S*secret(?!`)/)
    expect(markdown).toContain('`https://evil.test/?q=secret`')
    expect(markdown).toContain('`[x](https://evil.test)`')
  })
})

describe('finding blocks in a message', () => {
  it('finds fences at the start of a line, outside other fences', () => {
    const message = [
      'Text',
      '```kp-ui',
      '<Text>A</Text>',
      '```',
      '````md',
      '```kp-ui',
      '```',
      '````',
      '- item',
      '    ```kp-ui',
      '~~~knotport-ui',
      '~~~'
    ].join('\n')
    expect(kpUiBlockLines(message)).toEqual([2, 11])
    expect(kpUiBlockLines('no blocks')).toEqual([])
    expect(isKpUiFenceLanguage('KP-UI')).toBe(true)
    expect(isKpUiFenceLanguage('html')).toBe(false)
  })
})
