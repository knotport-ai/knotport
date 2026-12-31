// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { NativeChatToolRunWindowContext } from '../../tools/runs/native-chat-tool-run-window-context'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { MessageRow } from '../rows/NativeChatMessageRow'
import {
  NativeChatDisclosureContext,
  useNativeChatDisclosures
} from '../disclosure/native-chat-disclosure-store'

afterEach(cleanup)

const LONG = 'The list mixes two kinds of dates. '.repeat(8)
const thought = (
  id: string,
  text: string,
  from: number,
  to: number | undefined
): NativeChatMessage => ({
  id,
  role: 'reasoning',
  source: 'transcript',
  state: to === undefined ? 'running' : 'completed',
  timestamp: from,
  completedAt: to,
  blocks: [{ type: 'text', text }]
})

const FINDING = { isVisible: true, findActive: true }
const IDLE = { isVisible: true, findActive: false }

function Rows({
  rows,
  working = false
}: {
  /** Each row's thoughts: a lone one, or those of one pause. */
  rows: readonly (readonly NativeChatMessage[])[]
  working?: boolean
}): React.JSX.Element {
  const disclosures = useNativeChatDisclosures()
  return (
    <TooltipProvider>
      <NativeChatDisclosureContext.Provider value={disclosures}>
        {rows.map((thoughts) => (
          <MessageRow
            key={thoughts[0]!.id}
            message={thoughts[0]!}
            workRun={thoughts.length > 1 ? thoughts : undefined}
            activeTurnIsWorking={working}
            expandSignal={false}
            onScrollMessageToTop={() => {}}
          />
        ))}
      </NativeChatDisclosureContext.Provider>
    </TooltipProvider>
  )
}
const lines = () =>
  [...document.querySelectorAll('[data-native-chat-thought]')].map((line) => line.textContent)

it('says how long a thought took, not what it said, until it is opened', () => {
  render(<Rows rows={[[thought('t1', LONG, 0, 3_000)]]} />)
  expect(lines()).toEqual(['Thought for 3s'])
  expect(screen.queryByText(/two kinds of dates/)).toBeNull()
  fireEvent.click(screen.getByRole('button'))
  expect(screen.getByText(/two kinds of dates/).textContent).toContain(LONG.trim())
})

it('draws the thoughts of one pause as one line holding them all', () => {
  render(
    <Rows
      rows={[
        [
          thought('t1', 'Sort by date.', 0, 3_000),
          thought('t2', '', 3_000, 4_000),
          thought('t3', 'Then save it.', 9_000, 11_000)
        ]
      ]}
    />
  )
  expect(lines()).toEqual(['Thought for 6s'])
  expect(document.querySelector('[data-native-chat-tool-run-state]')).toBeNull()
  fireEvent.click(screen.getByRole('button'))
  expect(screen.getByText('Sort by date.')).toBeTruthy()
  expect(screen.getByText('Then save it.')).toBeTruthy()
})

it('stays open as a later thought joins it, whichever of the two the reader opened', () => {
  const first = thought('t1', 'Sort by date.', 0, 3_000)
  const second = thought('t2', 'Then save it.', 3_000, 5_000)
  const { rerender } = render(<Rows rows={[[first], [second]]} />)
  fireEvent.click(screen.getAllByRole('button')[1]!)
  expect(screen.queryByText('Sort by date.')).toBeNull()
  rerender(<Rows rows={[[first, second]]} />)
  expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByText('Sort by date.')).toBeTruthy()
  // One click closes the line for good.
  fireEvent.click(screen.getByRole('button'))
  expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
})

it('claims no end while the thought is open, and no time where none was seen', () => {
  const open = thought('t1', 'Sort by date.', 0, undefined)
  const { rerender } = render(<Rows rows={[[open]]} working />)
  expect(lines()).toEqual(['Thinking'])
  rerender(<Rows rows={[[open]]} />)
  expect(lines()).toEqual(['Thought'])
})

it('says what each thought was about while Find looks for words', () => {
  const pause = [
    thought('t1', 'Sort by date. Then by bed.', 0, 3_000),
    thought('t2', 'Save it.', 3_000, 5_000)
  ]
  const rows = (findActive: boolean) => (
    <NativeChatToolRunWindowContext.Provider value={findActive ? FINDING : IDLE}>
      <Rows rows={[pause]} />
    </NativeChatToolRunWindowContext.Provider>
  )
  const { rerender } = render(rows(true))
  expect(lines()).toEqual(['Thought for 5s · Sort by date · Save it'])
  rerender(rows(false))
  expect(lines()).toEqual(['Thought for 5s'])
})
