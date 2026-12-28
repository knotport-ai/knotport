// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { useMemo } from 'react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { readRichChatSelection } from '../../../../../shared/native-chat/copy/rich-copy-selection'
import type { RichCopyContent } from '../../../../../shared/native-chat/copy/rich-copy-document'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'
import {
  NativeChatBotKickoffContext,
  type NativeChatBotKickoffView
} from '../native-chat-bot-kickoff-view'
import { NativeChatInSubagentSheet } from '../subagents/native-chat-subagent-sheet-context'
import { KpUiMessageScope } from './KpUiMessageScope'
import { KpUiReplyCodeBlock } from './KpUiReplyCodeBlock'

// What the app's stylesheet says about the lines of a block; this page has none.
beforeAll(() => {
  const style = document.createElement('style')
  style.textContent =
    '.whitespace-pre-line { white-space: pre-line } [data-kp-ui=Text] [data-kp-ui=Text] { display: inline }'
  document.head.append(style)
  return () => style.remove()
})
afterEach(cleanup)

function Reply({ source }: { source: string }): React.JSX.Element {
  const content = `Before\n\n\`\`\`kp-ui\n${source}\n\`\`\`\n\nAfter\n`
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
            <div data-native-chat-scroll>
              <NativeChatMarkdown
                rowKey="m1"
                content={content}
                streaming={false}
                variant="document"
                renderCodeBlock={KpUiReplyCodeBlock}
              />
            </div>
          </KpUiMessageScope>
        </NativeChatInSubagentSheet>
      </NativeChatBotKickoffContext.Provider>
    </TooltipProvider>
  )
}

const draw = (source: string): HTMLElement =>
  render(<Reply source={source} />).container.querySelector<HTMLElement>(
    '[data-native-chat-scroll]'
  )!

/** What copying from the words before a block to the words after it gives. */
function copied(root: HTMLElement): RichCopyContent {
  const selection = document.getSelection()!
  const range = document.createRange()
  range.selectNodeContents(root)
  selection.removeAllRanges()
  selection.addRange(range)
  const content = readRichChatSelection(selection, root)
  if (!content) {
    throw new Error('Expected the block to copy in both formats')
  }
  return content
}

const lines = (root: HTMLElement): string[] => copied(root).text.split('\n').slice(2, -2)

describe('copying a kp-ui block', () => {
  it('keeps headings, words, marks and line breaks, one line each', () => {
    const root = draw(
      '<State n={3} />\n<Stack gap="lg"><Heading level={2}>Plan **now**</Heading><Text>First *soft* line\nand ~~old~~ `code`\n<Text tone="muted">inside</Text></Text>Loose words <Badge tone="success">Done</Badge></Stack>\n<Text>Worth **{n} points**</Text>'
    )
    const { text, html } = copied(root)
    expect(text).toBe(
      'Before\n\nPlan now\nFirst soft line\nand old code\ninside\nLoose words Done\nWorth 3 points\n\nAfter'
    )
    expect(html).toContain('<p><strong>Plan now</strong></p>')
    expect(html).toContain('First <em>soft</em> line<br>and <del>old</del> <code>code</code>')
    expect(html).toContain('Worth <strong>3 points</strong>')
    expect(html).not.toMatch(/<(?:h\d|ol|ul|div|span)\b|class=|style=|data-/)
  })

  it('never turns typed numbers into a list, or space between things into blank lines', () => {
    const root = draw(
      '<Stack gap="lg"><Text>1. First</Text><Text>2. Second</Text></Stack><Row><Text>Left</Text><Text>Right</Text></Row>'
    )
    expect(lines(root)).toEqual(['1. First', '2. Second', 'Left', 'Right'])
    expect(copied(root).html).not.toMatch(/<(?:ol|li)\b/)
  })

  it('gives only the page a reader sees of tabs, and only open sections', () => {
    const root = draw(
      '<Tabs><Tab label="One"><Text>Shown page</Text></Tab><Tab label="Two"><Text>Hidden page</Text></Tab></Tabs><Accordion><Section title="Closed"><Text>Folded words</Text></Section><Section title="Opened" open><Text>Unfolded words</Text></Section></Accordion>'
    )
    expect(lines(root)).toEqual(['Shown page', 'Unfolded words'])
    fireEvent.click(root.querySelectorAll('[data-kp-ui="Section"] > button')[1]!)
    expect(lines(root)).toEqual(['Shown page'])
  })

  it('leaves out every control and figure, and keeps the name of a ticked box', () => {
    const root = draw(
      [
        '<State v={4} city="b" ok={true} name="typed" />',
        '<Text>Kept</Text>',
        '<Slider label="Speed" bind="v" min={0} max={9} show={v + " m/s"} />',
        '<Select bind="city" label="City" options={[{ value: "a", label: "Oslo" }, { value: "b", label: "Rome" }]} />',
        '<Segmented bind="city" options={[{ value: "a", label: "North" }, { value: "b", label: "South" }]} />',
        '<Input bind="name" label="Name" />',
        '<TextInput bind="name" label="Notes" />',
        '<Checkbox bind="ok" label="Ready to send" hint="All tests pass" />',
        '<Toggle bind="ok" label="Notify me" />',
        '<Timer seconds={90} label="Break" />',
        '<Button tone="primary" action="go" send={{ v: v }}>Use this</Button>',
        '<Meter value={3} max={5} />',
        '<Icon name="check" />',
        '<Donut parts={[{ id: "t", label: "Tea", value: 3 }]} />',
        '<Matrix cols={[{ id: "mac", label: "Mac" }]} rows={[{ label: "Build", cells: ["ok"] }]} />',
        '<Flow lanes={[{ id: "w", label: "Web" }]} nodes={[{ id: "p", lane: "w", title: "Page" }]} edges={[]} />',
        '<Chart type="bar">\n| Day | Cups |\n| --- | --- |\n| Mon | 3 |\n</Chart>'
      ].join('\n')
    )
    expect(lines(root)).toEqual(['Kept', 'Ready to send', 'Notify me'])
  })

  it('copies a metric, a note, a card, and the rows of a table', () => {
    const root = draw(
      [
        '<State find="zzz" pick="a" />',
        '<Metric label="Range" value="42.5" unit="m" />',
        '<Callout tone="warning" title="Careful"><Text>Hot plate</Text></Callout>',
        '<Press set={{ pick: "a" }} on={pick == "a"}><Heading level={3}>Card</Heading><Text>Its words</Text></Press>',
        '<Table>\n| Name | State |\n| --- | --- |\n| Disk | <Badge tone="success">Done</Badge> |\n</Table>',
        '<Table filter={find}>\n| Other |\n| --- |\n| Row |\n</Table>'
      ].join('\n')
    )
    const { text, html } = copied(root)
    expect(text).toContain('Range\n42.5m\nCareful\nHot plate\nCard\nIts words')
    expect(text).toContain('Name\tState\nDisk\tDone')
    expect(text).not.toContain('No matching rows')
    expect(html).toContain('<p><strong>Careful</strong></p><p>Hot plate</p>')
    expect(html).toContain('<td>Disk</td><td>Done</td>')
  })

  it('copies a diff as code, without its line numbers', () => {
    const root = draw('<Diff file="a.ts" from={42}>\n const a = 1\n-old()\n+fresh()\n</Diff>')
    const { text, html } = copied(root)
    expect(text).toContain('a.ts\n const a = 1\n-old()\n+fresh()')
    expect(text).not.toMatch(/4[234]/)
    expect(html).toContain('<pre><code>')
  })
})
