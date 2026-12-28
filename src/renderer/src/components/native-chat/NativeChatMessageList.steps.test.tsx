// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type {
  NativeChatMessage,
  NativeChatToolCallBlock
} from '../../../../shared/native-chat/native-chat-types'
import type { NativeChatStepDensity } from '../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { NativeChatMessageList } from './NativeChatMessageList'
import type { NativeChatLiveSession } from './session/terminal/read/native-chat-live-session-contract'

// The window is active: these checks cover a turn's steps, not the New divider's away state.
vi.mock('@/lib/window-activity/use-window-active', () => ({
  useWindowActive: (enabled: boolean) => enabled
}))

let chats = 0
let sessionId = ''
beforeEach(() => {
  // A chat of its own, so no run stays open from the test before.
  sessionId = `steps-${(chats += 1)}`
  setDensity(undefined)
})
afterEach(cleanup)

function setDensity(nativeChatStepDensity: NativeChatStepDensity | undefined): void {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/fixture-home'), nativeChatStepDensity }
  })
}

let clock = 0
const row = (
  id: string,
  role: NativeChatMessage['role'],
  blocks: NativeChatMessage['blocks']
): NativeChatMessage => ({ id, role, source: 'transcript', timestamp: (clock += 1), blocks })
const say = (id: string, role: NativeChatMessage['role'], text: string) =>
  row(id, role, [{ type: 'text', text }])
const step = (
  callId: string,
  description: string,
  state: NativeChatToolCallBlock['state'] = 'completed'
) =>
  row(callId, 'assistant', [
    {
      type: 'tool-call',
      name: 'Bash',
      input: { command: `pnpm ${callId}`, description },
      callId,
      state
    }
  ])

const prompt = say('ask', 'user', 'Sort the planting list by date.')
const working = [prompt, step('read', 'Read the list'), step('sort', 'Sort it', 'running')]
const finished = [
  ...working.slice(0, 2),
  step('sort', 'Sort it'),
  say('reply', 'assistant', 'The list is in date order.')
]

function list(
  messages: NativeChatMessage[],
  isWorking: boolean,
  /** The turns the host says ended, by their prompt's id. */
  ended: readonly string[] = []
): React.JSX.Element {
  const session: NativeChatLiveSession = {
    messages,
    agent: 'helper',
    sessionId,
    status: 'ready',
    readPhase: 'ready',
    hasMore: false,
    loadingEarlier: false,
    olderHistoryGeneration: 0,
    loadEarlier: async () => 'applied'
  }
  return (
    <TooltipProvider>
      <NativeChatMessageList
        runtimeContext={null}
        session={session}
        isWorking={isWorking}
        settledTurns={new Map(ended.map((id) => [id, { startedAt: 0, workedSeconds: 48 }]))}
        expandSignal={false}
      />
    </TooltipProvider>
  )
}

const bar = () => document.querySelector<HTMLElement>('[data-native-chat-turn-status]')
const runs = () => [...document.querySelectorAll<HTMLElement>('[data-native-chat-tool-run-state]')]
const steps = () => document.querySelectorAll('[data-native-chat-tool-run-row]')
const isAbove = (one: Element, other: Element) =>
  (one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

describe("a turn's steps", () => {
  it('run as one line under the time, and fold behind it as the turn ends', () => {
    const { rerender } = render(list(working, true))
    expect(bar()!.textContent).toMatch(/^Working for /)
    expect(runs().map((run) => run.textContent)).toEqual(['Running 2 commandsSort it'])
    expect(isAbove(bar()!, runs()[0]!)).toBe(true)
    expect(screen.getByRole('status').textContent).toBe('Working…')

    rerender(list(finished, false))
    expect(bar()!.textContent).toMatch(/^Worked for /)
    expect(isAbove(bar()!, screen.getByText('The list is in date order.'))).toBe(true)
    expect(runs()).toEqual([])
    expect(screen.queryByRole('status')).toBeNull()

    // Opening the turn shows its run; opening the run shows its steps.
    fireEvent.click(bar()!)
    expect(runs().map((run) => run.textContent)).toEqual(['Ran 2 commands'])
    expect(steps()).toHaveLength(0)
    fireEvent.click(runs()[0]!)
    expect(steps()).toHaveLength(2)
  })

  it('stay in view as the turn ends where the reader opened the run', () => {
    const { rerender } = render(list(working, true))
    fireEvent.click(runs()[0]!)
    rerender(list(finished, false))
    expect(steps()).toHaveLength(2)
  })

  it.each([
    ['after the turn ended', true],
    ['straight from it, as a queued message does', false]
  ])('stay in view where the reader opened the run as the next turn starts %s', (_case, rests) => {
    const { rerender } = render(list(working, true))
    fireEvent.click(runs()[0]!)
    if (rests) {
      rerender(list(finished, false, ['ask']))
    }
    const next = [...finished, say('next', 'user', 'Thanks. Now the beds.'), step('beds', 'Sort')]
    rerender(list(next, true, ['ask']))
    expect(steps()).toHaveLength(2)
    rerender(list([...next, say('done', 'assistant', 'Sorted.')], false, ['ask', 'next']))
    expect(steps()).toHaveLength(2)

    // Only the reader folds it.
    fireEvent.click(bar()!)
    expect(steps()).toHaveLength(0)
  })

  it('fold where the reader opened nothing as a queued message starts the next turn', () => {
    const { rerender } = render(list(working, true))
    rerender(list([...finished, say('next', 'user', 'Thanks. Now the beds.')], true, ['ask']))
    expect(bar()!.textContent).toMatch(/^Worked for /)
    expect(runs()).toEqual([])
  })

  it('all show, live and just ended, when every step is asked for', () => {
    setDensity('every-step')
    const { rerender } = render(list(working, true))
    expect(steps()).toHaveLength(2)
    rerender(list(finished, false))
    expect(steps()).toHaveLength(2)
    // The next turn folds the one before it behind its time.
    rerender(list([...finished, say('next', 'user', 'Thanks. Now the beds.')], true))
    expect(steps()).toHaveLength(0)
  })
})
