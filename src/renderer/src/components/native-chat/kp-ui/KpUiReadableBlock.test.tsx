// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { KpUiBlockReader } from '../../../../../shared/kp-ui/compiler/kp-ui-block-reader'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'
import { KpUiMessageScope } from './KpUiMessageScope'
import { KpUiReplyCodeBlock } from './KpUiReplyCodeBlock'
import type * as KpUiTableModule from './KpUiTable'

const drawing = vi.hoisted(() => ({ breaks: false }))

vi.mock('./KpUiTable', async (original) => {
  const actual = await original<typeof KpUiTableModule>()
  return {
    ...actual,
    KpUiTable: (props: Parameters<typeof actual.KpUiTable>[0]) => {
      if (drawing.breaks) {
        throw new Error('The table could not be drawn')
      }
      return actual.KpUiTable(props)
    }
  }
})
vi.mock('@/diagnostics/crash-reporting/react-error-boundary-reporting', () => ({
  reportReactErrorBoundaryCrash: vi.fn()
}))

const BLOCK =
  '```kp-ui\n<State city="Porto" />\n<Stack>\n<Heading>Trip to {city}</Heading>\n<Table>\n| Time | Place |\n| --- | --- |\n| Mon | Pier |\n| Tue | Old town |\n</Table>\n</Stack>\n```\n'
const REPLY = `Before.\n\n${BLOCK}\nAfter.`

function Reply({
  content,
  scoped = content,
  readOnly,
  streaming = false
}: {
  content: string
  /** What the scope reads; null for a reply that has none around it. */
  scoped?: string | null
  readOnly?: boolean
  streaming?: boolean
}): React.JSX.Element {
  const markdown = (
    <NativeChatMarkdown
      content={content}
      streaming={streaming}
      variant="document"
      renderCodeBlock={KpUiReplyCodeBlock}
    />
  )
  return (
    <TooltipProvider>
      {scoped === null ? (
        markdown
      ) : (
        <KpUiMessageScope messageId="m1" content={scoped} readOnly={readOnly}>
          {markdown}
        </KpUiMessageScope>
      )}
    </TooltipProvider>
  )
}

function expectReadable(container: HTMLElement): void {
  expect(container.querySelector('[data-kp-ui-block], [data-native-chat-code-block]')).toBeNull()
  expect(screen.getByRole('heading', { name: 'Trip to Porto' })).toBeTruthy()
  expect(
    [...screen.getByRole('table').querySelectorAll('tr')].map((row) =>
      [...row.children].map((cell) => cell.textContent)
    )
  ).toEqual([
    ['Time', 'Place'],
    ['Mon', 'Pier'],
    ['Tue', 'Old town']
  ])
  expect(container.textContent).toMatch(/^\s*Before\..*After\.\s*$/s)
  expect(container.textContent).not.toMatch(/<\/?[A-Z]|kp-ui|```/)
}

beforeEach(() => {
  drawing.breaks = false
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('a visual block that cannot be drawn', () => {
  it('reads as its heading and table in a reply with no scope around it', () => {
    const { container } = render(<Reply content={REPLY} scoped={null} />)
    expectReadable(container)
  })

  it('reads as its heading and table when the scope read other text', () => {
    const { container } = render(<Reply content={REPLY} scoped="Something else." />)
    expectReadable(container)
  })

  it('reads as its heading and table after a list whose code hides its fence', () => {
    const content = `- \`\`\`js\n  run()\n  \`\`\`\n\n${BLOCK}`
    const { container } = render(<Reply content={content} />)
    expect(screen.getByRole('heading', { name: 'Trip to Porto' })).toBeTruthy()
    expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(2)
    const code = [...container.querySelectorAll('[data-native-chat-code-block]')]
    expect(code.map((block) => block.querySelector('pre')?.textContent?.trim())).toEqual(['run()'])
  })

  it('reads as its heading and table when drawing it fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    drawing.breaks = true
    const { container } = render(<Reply content={REPLY} />)
    expectReadable(container)
  })

  it('says so when it cannot even be read, and leaves the reply around it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(KpUiBlockReader.prototype, 'read').mockImplementation(() => {
      throw new Error('The block could not be read')
    })
    for (const scoped of [REPLY, null]) {
      const { container } = render(<Reply content={REPLY} scoped={scoped} />)
      expect(container.textContent?.replace(/\s+/g, ' ')).toMatch(
        /^Before\. ?Visualization unavailable ?After\.$/
      )
      cleanup()
    }
  })

  it('says so when it is all drawing and no words, but not when it is empty', () => {
    const fence = (source: string): string => `\`\`\`kp-ui\n${source}\n\`\`\`\n`
    const { container, rerender } = render(
      <Reply
        content={fence('<Canvas width=10 height=10><Circle x=5 y=5 r=2 /></Canvas>')}
        scoped={null}
      />
    )
    expect(container.textContent?.trim()).toBe('Visualization unavailable')
    rerender(<Reply content={fence('')} scoped={null} />)
    expect(container.textContent?.trim()).toBe('')
  })

  it('shows neither half a tag nor the notice while it arrives', () => {
    const { container, rerender } = render(<Reply content="" scoped={null} streaming />)
    for (let length = 12; length < REPLY.length; length += 5) {
      rerender(<Reply content={REPLY.slice(0, length)} scoped={null} streaming />)
      expect(container.textContent).not.toMatch(/<\/?[A-Z]|kp-ui|```|unavailable/)
      expect(container.querySelector('[data-native-chat-code-block]')).toBeNull()
    }
    rerender(<Reply content={REPLY} scoped={null} />)
    expectReadable(container)
  })
})

describe('a block that cannot be drawn, among others of its message', () => {
  const fence = (source: string): string => `\`\`\`kp-ui\n${source}\n\`\`\`\n`
  /** Its code hides the next fence from the scope, so that block is shown as Markdown. */
  const HIDES_NEXT = '- ```js\n  run()\n  ```\n'
  /** Not drawn while `drawing.breaks`. */
  const TABLE = '\n<Table>\n| Seat |\n| --- |\n| Aisle |\n</Table>'
  const PLAN =
    '<State plan="team" on=false />\n<ChoiceGroup bind="plan" label="Plan" options="starter:Starter,team:Team" /><Toggle bind="on" label="Annual" />'
  const COST =
    '<Metric label="Cost" value={fmt((plan == "team" ? 24 : 12) * (on ? 10 : 12), "usd")} />'
  const costs = (container: HTMLElement): string[] => container.textContent?.match(/\$\d+/g) ?? []

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it.each([
    ['its fence is missed', [fence(PLAN), HIDES_NEXT, fence(COST)], false],
    ['drawing it fails', [fence(PLAN), fence(COST + TABLE)], true]
  ])('counts with what they hold and what the reader sets when %s', (_, parts, breaks) => {
    drawing.breaks = breaks
    const { container } = render(<Reply content={parts.join('\n')} />)
    expect(container.querySelectorAll('[data-kp-ui-block]')).toHaveLength(1)
    expect(container.querySelector('[data-kp-ui="Metric"]')).toBeNull()
    expect(costs(container)).toEqual(['$288'])
    fireEvent.click(screen.getByRole('radio', { name: 'Starter' }))
    expect(costs(container)).toEqual(['$144'])
    fireEvent.click(screen.getByRole('switch', { name: 'Annual' }))
    expect(costs(container)).toEqual(['$120'])
  })

  it.each([
    ['its fence is missed', [HIDES_NEXT, fence(PLAN), 'So:\n', fence(COST)], false],
    ['drawing it fails', [fence(PLAN + TABLE), fence(COST)], true]
  ])('still gives them what it holds when %s', (_, parts, breaks) => {
    drawing.breaks = breaks
    const { container } = render(<Reply content={parts.join('\n')} />)
    expect(container.querySelectorAll('[data-kp-ui-block]')).toHaveLength(1)
    expect(container.querySelector('[data-kp-ui="Metric"]')?.textContent).toBe('Cost$288')
  })

  it.each([
    ['its fence is missed', [fence('<Text>Plans</Text>'), HIDES_NEXT, fence(COST)], false],
    ['drawing it fails', [fence('<Text>Plans</Text>'), fence(COST + TABLE)], true]
  ])(
    'says it is missing, not a wrong figure, when none holds a value and %s',
    (_, parts, breaks) => {
      drawing.breaks = breaks
      const { container } = render(<Reply content={parts.join('\n')} />)
      expect(costs(container)).toEqual([])
      expect(container.querySelectorAll('[data-kp-ui-unavailable]')).toHaveLength(1)
      expect(container.textContent).toContain('Plans')
    }
  )

  it('says it is missing with no scope around it, unless it holds every value itself', () => {
    const slider = '<Slider bind="n" min=1 max=9 label="Seats" /><Text>{fmt(n * 12, "usd")}</Text>'
    const { container, rerender } = render(<Reply content={fence(COST)} scoped={null} />)
    for (const source of [COST, slider]) {
      rerender(<Reply content={fence(source)} scoped={null} />)
      expect(container.textContent?.trim()).toBe('Visualization unavailable')
    }
    rerender(<Reply content={fence(`<State n=2 />${slider}`)} scoped={null} />)
    expect(costs(container)).toEqual(['$24'])
  })

  it('takes its own place among them, so the last State is the one that counts', () => {
    const seats = (count: number): string => fence(`<State n=${count} /><Text>${count}: {n}</Text>`)
    const { container, rerender } = render(
      <Reply content={[seats(1), HIDES_NEXT, seats(2)].join('\n')} />
    )
    expect(container.textContent).toMatch(/1: 2.*2: 2/s)
    rerender(<Reply content={[seats(1), HIDES_NEXT, seats(2), 'So:\n', seats(3)].join('\n')} />)
    expect(container.querySelectorAll('[data-kp-ui-block]')).toHaveLength(2)
    expect(container.textContent).toMatch(/1: 3.*2: 3.*3: 3/s)
  })

  it('waits for a value still to come, and says nothing of a block that only holds some', () => {
    const start = [HIDES_NEXT, fence(COST), 'With:\n'].join('\n')
    const { container, rerender } = render(<Reply content={start} streaming />)
    expect(container.textContent).not.toMatch(/\$|unavailable/)
    rerender(<Reply content={`${start}\n${fence('<State plan="team" on=false />')}`} streaming />)
    expect(costs(container)).toEqual(['$288'])
    const held = [HIDES_NEXT, fence('<State plan="team" on=false />'), 'So:\n', fence(COST)]
    rerender(<Reply content={held.join('\n')} />)
    expect(costs(container)).toEqual(['$288'])
    expect(container.querySelector('[data-kp-ui-unavailable]')).toBeNull()
  })
})

describe('a block shown as Markdown because of what is in it', () => {
  const fence = (source: string): string => `\`\`\`kp-ui\n${source}\n\`\`\`\n`
  const WORDS = 'Cost {count == 2 ? 288 : 144}'
  const HOLDS_COUNT = fence('<State count=2 />')
  const said = (container: HTMLElement): string | undefined =>
    container.textContent?.replace(/\s+/g, ' ').trim()

  it.each([
    ['it has no tags', WORDS],
    ['its tags go too deep', `${'<Stack>'.repeat(20)}<Text>${WORDS}</Text>`]
  ])('gives a figure only with the value it rests on, when %s', (_, source) => {
    const { container, rerender } = render(<Reply content={fence(source)} />)
    expect(said(container)).toBe('Visualization unavailable')
    expect(container.querySelectorAll('[data-kp-ui-unavailable]')).toHaveLength(1)
    // The value may come before the block that needs it, or after.
    for (const parts of [
      [HOLDS_COUNT, fence(source)],
      [fence(source), HOLDS_COUNT]
    ]) {
      rerender(<Reply key={parts[0]} content={parts.join('\nSo:\n\n')} />)
      expect(said(container)?.replace('So:', '').trim()).toBe('Cost 288')
    }
  })

  it('follows what the reader sets in another block', () => {
    const slider = fence('<Slider bind="count" label="Seats" min=1 max=9 value=1 />')
    const { container } = render(<Reply content={`${slider}\n${fence(WORDS)}`} />)
    expect(said(container)).toMatch(/Cost 144$/)
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Seats' }), { key: 'ArrowRight' })
    expect(said(container)).toMatch(/Cost 288$/)
  })

  it('stays drawn, from start to end, when it holds a value beside its words', () => {
    const start = '```kp-ui\n<State count=2 />\nCost {count == 2 ? 288 : 144} in all'
    const { container, rerender } = render(<Reply content={start} streaming />)
    const drawn = container.querySelector('[data-kp-ui-block]')
    expect(drawn?.textContent).toContain('Cost 288')
    rerender(<Reply content={`${start}\n\`\`\`\n`} />)
    expect(container.querySelector('[data-kp-ui-block]')).toBe(drawn)
  })

  it('shows neither a figure nor the notice until the message has all arrived', () => {
    const lacking = `Before.\n\n${fence(WORDS)}`
    const { container, rerender } = render(<Reply content="" streaming />)
    for (let length = 1; length <= lacking.length; length += 1) {
      rerender(<Reply content={lacking.slice(0, length)} streaming />)
      expect(said(container)).not.toMatch(/\d|unavailable/)
    }
    rerender(<Reply content={`${lacking}\n${HOLDS_COUNT}`} streaming />)
    expect(said(container)).toMatch(/^Before\. ?Cost 288$/)
    rerender(<Reply content={lacking} key="again" />)
    expect(said(container)).toMatch(/^Before\. ?Visualization unavailable$/)
  })
})

describe('what stays code', () => {
  const quoted = '> ```kp-ui\n> <Text>A</Text>\n> ```\n'
  const listed = '- Like this:\n\n  1. ```kp-ui\n     <Text>B</Text>\n     ```\n'

  it.each([
    ['with a scope', undefined],
    ['without one', null]
  ])('is an example in a quote or a list, and ordinary code, %s', (_, scoped) => {
    const { container } = render(
      <Reply content={`${quoted}\n${listed}\n\`\`\`ts\nconst a = 1\n\`\`\`\n`} scoped={scoped} />
    )
    expect(
      [...container.querySelectorAll('[data-native-chat-code-block] pre')].map((pre) =>
        pre.textContent?.trim()
      )
    ).toEqual(['<Text>A</Text>', '<Text>B</Text>', 'const a = 1'])
    expect(screen.getAllByRole('button', { name: 'Copy code' })).toHaveLength(3)
    expect(container.querySelector('[data-kp-ui-block]')).toBeNull()
  })
})

describe('images in the words of a read-only block', () => {
  it('stay links the reader may open', () => {
    const content = '```kp-ui\nSee ![the pier](https://images.example.test/pier.png)\n```\n'
    const { container } = render(<Reply content={content} readOnly />)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByRole('link', { name: 'the pier' }).getAttribute('href')).toBe(
      'https://images.example.test/pier.png'
    )
  })
})
