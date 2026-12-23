// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useMemo } from 'react'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { KP_UI_PLAN_BLOCK } from '../../../../../shared/kp-ui/compiler/kp-ui-plan-block.test-fixture'
import { parseKpUiSubmission } from '../../../../../shared/kp-ui/kp-ui-submission'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'
import { NativeChatUserMessageBody } from '../messages/rows/NativeChatUserMessageBody'
import {
  NativeChatBotKickoffContext,
  type NativeChatBotKickoffView
} from '../native-chat-bot-kickoff-view'
import { NativeChatInSubagentSheet } from '../subagents/native-chat-subagent-sheet-context'
import { KpUiMessageScope } from './KpUiMessageScope'
import { KpUiReplyCodeBlock } from './KpUiReplyCodeBlock'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

type Send = NativeChatBotKickoffView['send']
const accept: Send = () => Promise.resolve(true)

const fenced = (...blocks: string[]): string =>
  blocks.map((block) => `\`\`\`kp-ui\n${block}\n\`\`\`\n`).join('\nBetween.\n\n')

function Reply({
  content,
  streaming = false,
  send = accept,
  inSheet = false
}: {
  content: string
  streaming?: boolean
  send?: Send
  inSheet?: boolean
}): React.JSX.Element {
  const chat = useMemo(
    (): NativeChatBotKickoffView => ({
      live: false,
      send,
      sendBlockedReason: () => undefined,
      bot: null,
      sessionId: 'session',
      firstScreen: null,
      firstKickoffId: null
    }),
    [send]
  )
  return (
    <TooltipProvider>
      <NativeChatBotKickoffContext.Provider value={chat}>
        <NativeChatInSubagentSheet value={inSheet}>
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

const part = (container: HTMLElement, name: string): HTMLElement[] => [
  ...container.querySelectorAll<HTMLElement>(`[data-kp-ui="${name}"]`)
]

describe('a visual block in a reply', () => {
  it('draws all 18 elements inside the reply, between its paragraphs', () => {
    const { container } = render(
      <Reply content={`Before.\n\n${fenced(KP_UI_PLAN_BLOCK)}\nAfter.`} />
    )
    for (const name of [
      'Stack',
      'Row',
      'Grid',
      'Tabs',
      'Accordion',
      'Heading',
      'Text',
      'Metric',
      'Badge',
      'Callout',
      'Table',
      'Chart',
      'Diff',
      'Button',
      'Toggle',
      'Slider',
      'TextInput',
      'ChoiceGroup'
    ]) {
      if (name === 'Callout') {
        // Its `when` hides it until there are more than 50 seats.
        expect(part(container, name)).toHaveLength(0)
        continue
      }
      expect(part(container, name).length, name).toBeGreaterThan(0)
    }
    expect(container.textContent).toMatch(/^Before\..*Hosting for 18 people.*After\.$/s)
    expect(container.textContent).not.toMatch(/undefined|NaN|\[object|<State|fmt\(/)
    expect(container.querySelector('[data-native-chat-code-block]')).toBeNull()
  })

  it('draws a callout, a highlighted row and table text with its links', () => {
    const { container } = render(
      <Reply
        content={fenced(
          '<Callout tone="danger" title="Stop">Read [the note](https://example.com/a).</Callout><Table highlight="Team">\n| Plan | Cost |\n|---|--:|\n| Team | **$24** |\n| Scale | $49 |\n</Table>'
        )}
      />
    )
    expect(screen.getByRole('note').textContent).toBe('StopRead the note.')
    expect(screen.getByRole('link', { name: 'the note' }).getAttribute('href')).toBe(
      'https://example.com/a'
    )
    expect(
      [...container.querySelectorAll('tr[data-highlighted]')].map((row) => row.textContent)
    ).toEqual(['Team$24'])
  })

  it.each(['bar', 'line', 'area', 'donut', 'sparkline'])('says a %s chart aloud', (type) => {
    render(
      <Reply
        content={fenced(
          `<Chart type="${type}" title="Runs" data={[["Jan", 1200], ["Feb", 1500], ["Mar", 0]]} />`
        )}
      />
    )
    expect(screen.getByRole('img', { name: 'Runs: Jan 1,200, Feb 1,500, Mar 0' })).toBeTruthy()
  })

  it('stands each value on its own bar, above it or below a negative one', () => {
    const { container } = render(
      <Reply
        content={fenced(
          '<Chart type="bar" format="usd" highlight="team" data={[["starter", 25], ["team", 50], ["macOS", 100], ["Refund", -100]]} />'
        )}
      />
    )
    const bars = [...container.querySelectorAll<HTMLElement>('[data-kp-ui-bar]')]
    const values = [...container.querySelectorAll<HTMLElement>('[data-kp-ui-bar-value]')]
    expect(bars.map(({ style }) => [style.bottom, style.height])).toEqual([
      ['50%', '12.5%'],
      ['50%', '25%'],
      ['50%', '50%'],
      ['0%', '50%']
    ])
    expect(values.map(({ textContent, style }) => [textContent, style.bottom])).toEqual([
      ['$25', '62.5%'],
      ['$50', '75%'],
      ['$100', '100%'],
      ['-$100', '0%']
    ])
    // A key is shown as a name, still matches the highlight, and a written name is left alone.
    expect(container.querySelector('[data-highlighted]')?.getAttribute('title')).toBe('Team: $50')
    expect(screen.getByText('macOS')).toBeTruthy()
  })

  it('keeps ordinary code, and a block inside a quote, as code', () => {
    const { container } = render(
      <Reply content={'```ts\nconst a = 1\n```\n\n> ```kp-ui\n> <Text>A</Text>\n> ```\n'} />
    )
    expect(container.querySelectorAll('[data-native-chat-code-block]')).toHaveLength(2)
    expect(container.querySelector('[data-kp-ui-block]')).toBeNull()
  })
})

describe('changing a value', () => {
  it('updates everything that reads it, in the same block and in others', () => {
    const { container } = render(
      <Reply
        content={fenced(
          '<State plan="team" on=false />\n<ChoiceGroup bind="plan" label="Plan" options="starter:Starter,team:Team" /><Toggle bind="on" label="Annual" />',
          '<Metric label="Cost" value={fmt((plan == "team" ? 24 : 12) * (on ? 10 : 12), "usd")} />'
        )}
      />
    )
    const metric = () => part(container, 'Metric')[0]?.textContent
    expect(metric()).toBe('Cost$288')
    fireEvent.click(screen.getByRole('radio', { name: 'Starter' }))
    expect(metric()).toBe('Cost$144')
    fireEvent.click(screen.getByRole('switch', { name: 'Annual' }))
    expect(metric()).toBe('Cost$120')
  })

  it('moves a slider, filters a table and picks several choices', () => {
    const { container } = render(
      <Reply
        content={fenced(
          '<Slider bind="n" label="Seats" min=1 max=9 value=4 /><Text>{n * 2}</Text><TextInput bind="q" label="Find" /><Table filter={q}>\n| Plan |\n|---|\n| Team |\n| Scale |\n</Table><ChoiceGroup multiple bind="t" options="a,b" /><Text>{count(t)} of {contains(t, "b") ? "b" : "none"}</Text>'
        )}
      />
    )
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Seats' }), { key: 'ArrowRight' })
    expect(part(container, 'Text')[0]?.textContent).toBe('10')
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'sc' } })
    expect(container.querySelector('tbody')?.textContent).toBe('Scale')
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'zz' } })
    expect(screen.getByText('No matching rows')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: 'a' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'b' }))
    expect(part(container, 'Text')[1]?.textContent).toBe('2 of b')
  })

  it('switches tabs and unfolds a section, and hides the rest from assistive tools', async () => {
    const { container } = render(
      <Reply
        content={fenced(
          '<Tabs><Tab label="One">First</Tab><Tab label="Two">Second</Tab></Tabs><Accordion><Section title="More">Folded</Section></Accordion>'
        )}
      />
    )
    const [one, two] = part(container, 'Tab')
    expect([one?.inert, two?.inert]).toEqual([false, true])
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Two' }), { button: 0 })
    expect([one?.inert, two?.inert]).toEqual([true, false])
    const section = screen.getByRole('button', { name: 'More' })
    expect(section.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(section)
    expect(section.getAttribute('aria-expanded')).toBe('true')
  })
})

describe('a reply still being written', () => {
  it('grows in place and keeps what the reader set, with its button held until it is whole', () => {
    const start = '```kp-ui\n<Slider bind="n" label="Seats" min=1 max=9 value=4 /><Text>{n} se'
    const { container, rerender } = render(<Reply content={start} streaming />)
    const slider = screen.getByRole('slider', { name: 'Seats' })
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    const more = `${start}ats</Text><Button action="go">Go</Button>`
    rerender(<Reply content={more} streaming />)
    expect(screen.getByRole('slider', { name: 'Seats' })).toBe(slider)
    expect(part(container, 'Text')[0]?.textContent).toBe('5 seats')
    expect(screen.getByRole('button', { name: 'Go' })).toHaveProperty('disabled', true)
    // The closing fence settles the block even while the reply goes on.
    rerender(<Reply content={`${more}\n\`\`\`\n\nAnd so`} streaming />)
    expect(screen.getByRole('slider', { name: 'Seats' })).toBe(slider)
    expect(screen.getByRole('button', { name: 'Go' })).toHaveProperty('disabled', false)
  })

  it('never shows half a tag, at any length', () => {
    const content = fenced(KP_UI_PLAN_BLOCK)
    const { container, rerender } = render(<Reply content="" streaming />)
    for (let length = 10; length < content.length; length += 7) {
      rerender(<Reply content={content.slice(0, length)} streaming />)
      expect(container.textContent).not.toMatch(/<\/?[A-Z]|=\{|undefined|NaN/)
    }
  })

  it('falls back to Markdown for a block with no elements or too much in it', () => {
    const { container, rerender } = render(
      <Reply content={fenced('Only **words** here.\n\n- one\n- two')} />
    )
    expect(container.querySelector('strong')?.textContent).toBe('words')
    expect(container.querySelectorAll('li')).toHaveLength(2)
    rerender(<Reply content={fenced(`${'<Stack>'.repeat(20)}<Text>Deep</Text>`)} />)
    expect(container.textContent).toBe('Deep')
    rerender(<Reply content={fenced('a'.repeat(40_000))} />)
    expect(container.textContent).toBe('This visual was too large to display.')
  })
})

describe('deciding', () => {
  const decision =
    '<State plan="team" note="secret" /><Button action="apply_plan" tone="primary" send={{plan}}>Apply {plan}</Button><Button action="skip">Skip</Button><Toggle bind="a" label="A" />'

  it('sends one message with only what the button names, then holds the block still', async () => {
    const send = vi.fn<Send>(() => Promise.resolve(true))
    render(<Reply content={fenced(decision)} send={send} />)
    const apply = screen.getByRole('button', { name: 'Apply team' })
    fireEvent.click(apply)
    fireEvent.click(apply)
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(apply.getAttribute('aria-busy')).toBeNull())
    expect(send).toHaveBeenCalledOnce()
    const [text = '', mode] = send.mock.calls[0] ?? []
    expect(mode).toBe('continuation')
    expect(text).not.toContain('secret')
    expect(parseKpUiSubmission(text)).toEqual({
      type: 'kp-ui.submit',
      v: 1,
      action: 'apply_plan',
      label: 'Apply team',
      block: 'b0',
      values: { plan: 'team' }
    })
    for (const control of [apply, screen.getByRole('switch', { name: 'A' })]) {
      expect(control).toHaveProperty('disabled', true)
    }
    expect(apply.textContent).toBe('Apply teamApplied')
    expect(screen.getByRole('button', { name: 'Skip' }).textContent).toBe('Skip')
  })

  it('offers the button again after a refusal, but not after an unconfirmed send', async () => {
    const send = vi
      .fn<Send>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('unconfirmed'))
    render(<Reply content={fenced(decision)} send={send} />)
    const apply = screen.getByRole('button', { name: 'Apply team' })
    fireEvent.click(apply)
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(apply).toHaveProperty('disabled', false)
    fireEvent.click(apply)
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
    expect(apply).toHaveProperty('disabled', true)
    // Nothing says it was applied when nobody knows that the Bot got it.
    expect(apply.textContent).toBe('Apply team')
  })

  it('asks first when told to, and changes cells without telling the Bot', async () => {
    const send = vi.fn<Send>(() => Promise.resolve(true))
    const { container } = render(
      <Reply
        content={fenced(
          '<State n=1 /><Text>{n}</Text><Button set={{n: n + 1}}>More</Button><Button action="drop" tone="danger" confirm="Delete it?">Delete</Button>'
        )}
        send={send}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(part(container, 'Text')[0]?.textContent).toBe('2')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(send).not.toHaveBeenCalled()
    const question = within(screen.getByRole('group', { name: 'Delete it?' }))
    await act(async () => {
      fireEvent.click(question.getByRole('button', { name: 'Delete' }))
    })
    expect(send).toHaveBeenCalledOnce()
  })

  it('takes no decision in a read-only sheet', () => {
    render(<Reply content={fenced(decision)} inSheet />)
    expect(screen.getByRole('button', { name: 'Skip' })).toHaveProperty('disabled', true)
  })

  it('shows the decision in the chat as what was chosen', () => {
    const { container } = render(
      <TooltipProvider>
        <NativeChatUserMessageBody
          messageId="u1"
          markdown='<kp-ui-submit action="apply_plan" label="Apply plan" block="b0">{"plan":"team","annual":true}</kp-ui-submit>'
        />
      </TooltipProvider>
    )
    expect(container.querySelector('[data-kp-ui-submission]')?.textContent).toBe(
      'Apply planplanteamannualYes'
    )
    expect(container.textContent).not.toContain('kp-ui-submit')
  })
})

describe('theme and safety', () => {
  it('takes its colours from theme tokens and draws no borders of its own', () => {
    const { container } = render(<Reply content={fenced(KP_UI_PLAN_BLOCK)} />)
    const own = [...container.querySelectorAll<HTMLElement>('[data-kp-ui-block] *')].filter(
      (element) => !element.matches('[data-slot], [data-slot] *') || element.closest('figure')
    )
    const classes = own.map((element) => element.getAttribute('class') ?? '').join(' ')
    expect(classes).not.toMatch(/#[0-9a-f]{3,8}\b|\brgb|\boklch|(?:^|\s)border(?:-[a-z]|\s|$)/)
    expect(classes).toMatch(/bg-foreground\/4/)
    expect(classes).toMatch(/bg-theme-accent/)
    // Only a chart places its marks with inline styles, and never a colour.
    const styles = own.map((element) => element.getAttribute('style') ?? '').join(' ')
    expect(styles).not.toMatch(/color|background|url/)
  })

  it('turns markup in the source or in a value into nothing that runs', () => {
    const { container } = render(
      <Reply
        content={fenced(
          '<State v="<img src=x onerror=alert(1)>" /><Text>{v}</Text><script>alert(1)</script><iframe src="https://example.com" /><Text>[a](javascript:alert(1))</Text>'
        )}
      />
    )
    expect(container.querySelector('script, iframe, img, a')).toBeNull()
    expect(part(container, 'Text')[0]?.textContent).toBe('<img src=x onerror=alert(1)>')
  })
})
