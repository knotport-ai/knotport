// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useMemo } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'
import {
  NativeChatBotKickoffContext,
  type NativeChatBotKickoffView
} from '../native-chat-bot-kickoff-view'
import { NativeChatInSubagentSheet } from '../subagents/native-chat-subagent-sheet-context'
import { KpUiMessageScope } from './KpUiMessageScope'
import { KpUiReplyCodeBlock } from './KpUiReplyCodeBlock'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function Block({
  source,
  streaming = false
}: {
  source: string
  streaming?: boolean
}): React.JSX.Element {
  const content = streaming ? `\`\`\`kp-ui\n${source}` : `\`\`\`kp-ui\n${source}\n\`\`\`\n`
  const chat = useMemo(
    (): NativeChatBotKickoffView => ({
      live: false,
      send: () => Promise.resolve(true),
      sendBlockedReason: () => undefined,
      bot: null,
      sessionId: 'session',
      firstScreen: null,
      firstKickoffId: null
    }),
    []
  )
  return (
    <TooltipProvider>
      <NativeChatBotKickoffContext.Provider value={chat}>
        <NativeChatInSubagentSheet value={false}>
          <KpUiMessageScope messageId="m1" content={content}>
            <NativeChatMarkdown
              rowKey="m1"
              content={content}
              streaming={streaming}
              variant="document"
              renderCodeBlock={KpUiReplyCodeBlock}
            />
          </KpUiMessageScope>
        </NativeChatInSubagentSheet>
      </NativeChatBotKickoffContext.Provider>
    </TooltipProvider>
  )
}

const draw = (source: string): HTMLElement => render(<Block source={source} />).container
const part = (container: HTMLElement, name: string): HTMLElement[] => [
  ...container.querySelectorAll<HTMLElement>(`[data-kp-ui="${name}"]`)
]

describe('drawings', () => {
  it('moves a curve and every number when a handle is moved by keyboard', () => {
    const container = draw(
      '<State r={3} /><Canvas x={[0, 10]} y={[0, 5]}><Curve points={[[0, 0], [r, r]]} /><Handle x={r} y={1} set={{ r: clamp(px, 1, 9) }} /></Canvas><Text>{fixed(r, 1)}</Text>'
    )
    const curve = () => container.querySelector('svg path')?.getAttribute('d')
    const before = curve()
    const handle = container.querySelector('[data-kp-ui-handle]')
    expect(handle?.getAttribute('tabindex')).toBe('0')
    fireEvent.keyDown(handle!, { key: 'ArrowRight' })
    expect(curve()).not.toBe(before)
    expect(Number(part(container, 'Text')[0]?.textContent)).toBeGreaterThan(3)
  })

  it('leaves out a shape whose place cannot be worked out, and keeps the rest', () => {
    const container = draw(
      '<Canvas x={[0, 10]} y={[0, 5]}><Circle x={1 / 0} y={1} r={4} /><Circle x={2} y={1} r={4} /></Canvas>'
    )
    expect(container.querySelectorAll('svg circle')).toHaveLength(1)
    expect(container.innerHTML).not.toMatch(/NaN|Infinity/)
  })

  it('plots a formula and follows its value', () => {
    const container = draw(
      '<State k={1} /><Let f={x => k * x} /><Plot x={[0, 4]} y={[0, 20]} series={[{ id: "a", label: "Cost", points: map(range(0, 4), x => [x, f(x)]) }]} /><Button set={{ k: 4 }}>More</Button>'
    )
    const lines = () =>
      [...part(container, 'Plot')[0]!.querySelectorAll('path')].map((path) =>
        path.getAttribute('d')
      )
    const before = lines()
    expect(before.length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(lines()).not.toEqual(before)
  })
})

describe('picking a part', () => {
  it('shows what belongs to the column, and keeps it when pressed again', () => {
    const container = draw(
      '<State col="mac" /><Matrix cols={[{ id: "mac", label: "Mac" }, { id: "web", label: "Web" }]} rows={[{ label: "Build", cells: ["ok", "bad"] }]} bind="col" /><Text>{col}</Text>'
    )
    const web = screen.getByRole('button', { name: /Web/ })
    fireEvent.click(web)
    expect(part(container, 'Text')[0]?.textContent).toBe('web')
    fireEvent.click(web)
    expect(part(container, 'Text')[0]?.textContent).toBe('web')
  })

  it('makes a card selectable without nesting a button in a button', () => {
    const container = draw(
      '<State pick="a" /><Each of={["a", "b"]} as="id"><Press set={{ pick: id }} on={pick == id}><Heading level={3}>Plan {id}</Heading></Press></Each><Text>{pick}</Text>'
    )
    expect(container.querySelector('button button')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Plan b/ }))
    expect(part(container, 'Text')[0]?.textContent).toBe('b')
  })
})

describe('words from values', () => {
  it('sets bold written in a value, and never a link or markup', () => {
    const container = draw(
      '<Let line={"**Fast** [a](https://example.com) <b>x</b>"} /><Text>{line}</Text>'
    )
    expect(container.querySelector('.font-semibold')?.textContent).toBe('Fast')
    expect(container.querySelector('[data-kp-ui-block] a, [data-kp-ui-block] b')).toBeNull()
  })

  it('never puts one paragraph inside another when a list stands in a sentence', () => {
    const complain = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const container = draw(
      '<Text>Days: <Each of={["Mon", "Tue"]} as="day"><Text tone="muted">{day}</Text></Each></Text>'
    )
    expect(container.textContent).toContain('MonTue')
    expect(container.querySelector('p p, p div')).toBeNull()
    expect(complain).not.toHaveBeenCalled()
  })

  it('lowers a subscript written in any script', () => {
    const container = draw('<Formula>A_\u5408 = v_0^2</Formula>')
    expect([...container.querySelectorAll('sub')].map((sub) => sub.textContent)).toEqual([
      '\u5408',
      '0'
    ])
  })
})

describe('empty and streaming states', () => {
  it('suppresses "No data" and reserves height while a chart block is arriving, then shows empty copy once settled', () => {
    const source = '<Chart title="Monthly revenue" type="bar" x="month" y="amount" />'
    const { container, rerender } = render(<Block source={source} streaming />)
    expect(screen.queryByText('No data for this chart')).toBeNull()
    expect(container.querySelector('[data-kp-ui-arriving]')).toBeTruthy()

    rerender(<Block source={source} streaming={false} />)
    expect(screen.getByText('Monthly revenue')).toBeTruthy()
    expect(screen.getByText('No data for this chart')).toBeTruthy()
    expect(container.querySelector('[data-kp-ui-arriving]')).toBeNull()
  })

  it('shows only "No matching rows" and never "No rows" when a table filter hides every row', () => {
    draw('<State q="zzz" /><Table filter={q}>\n| Name |\n|---|\n| Alpha |\n</Table>')
    expect(screen.getByText('No matching rows')).toBeTruthy()
    expect(screen.queryByText('No rows')).toBeNull()
  })
})
