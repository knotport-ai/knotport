// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatLiveLine } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import type { NativeChatAwaitedPrompt } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-foot-status'
import {
  NativeChatDisclosureContext,
  useNativeChatDisclosures
} from '../../messages/disclosure/native-chat-disclosure-store'
import { NativeChatReasoningRow } from '../../messages/reasoning/NativeChatReasoningRow'
import { NativeChatTurnFoot } from './NativeChatTurnFoot'

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const thought = (id: string, text: string): NativeChatMessage => ({
  id,
  role: 'reasoning',
  state: 'running',
  source: 'transcript',
  timestamp: 40,
  blocks: [{ type: 'text', text }]
})
const thinkingOn = (message: NativeChatMessage | null, markdown = ''): NativeChatLiveLine => ({
  thinking: true,
  stopping: false,
  activityText: null,
  waitingFor: null,
  reasoning: message && { message, markdown }
})

function foot(
  line: NativeChatLiveLine,
  startedAt: number | null = null,
  awaiting: NativeChatAwaitedPrompt | null = null
): React.JSX.Element {
  return (
    <NativeChatTurnFoot
      line={line}
      awaiting={awaiting}
      joinsAbove={false}
      thinkingStartedAt={startedAt}
      isFollowingEnd={() => true}
    />
  )
}
const clock = () => document.querySelector('[data-native-chat-thinking-for]')?.textContent
const pass = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms)
  })

it('counts how long the agent has been thinking, and reads out only that it thinks', () => {
  render(foot(thinkingOn(null), 996_000))
  expect(clock()).toBe('Thinking for 4s')
  pass(3_000)
  expect(clock()).toBe('Thinking for 7s')
  const line = screen.getByRole('status')
  const spoken = [...line.querySelectorAll('.sr-only')].map((words) => words.textContent)
  expect(spoken).toEqual(['Thinking'])
  expect(
    document.querySelector('[data-native-chat-thinking-for]')!.getAttribute('aria-hidden')
  ).toBe('true')
  // Nothing to read in it yet, so nothing opens.
  expect(line.querySelector('button')).toBeNull()
})

it('counts each thought anew, from its first sight where its start is not known', () => {
  const { rerender } = render(foot(thinkingOn(thought('t1', 'Sort.'), 'Sort.')))
  expect(clock()).toBe('Thinking for 1s')
  pass(5_000)
  expect(clock()).toBe('Thinking for 5s')
  rerender(foot(thinkingOn(thought('t2', 'Save.'), 'Save.')))
  expect(clock()).toBe('Thinking for 1s')
})

it('gives way to what a person is waited for', () => {
  render(foot(thinkingOn(thought('t1', 'Sort.'), 'Sort.'), null, 'approval'))
  expect(screen.getByRole('status').textContent).toBe('Waiting for approval')
  expect(clock()).toBeUndefined()
})

it('opens the thought, which stays open in its own row once it ends', () => {
  const words = 'Sort by date first. Then by bed.'
  function Turn({ ended }: { ended: boolean }): React.JSX.Element {
    const message = thought('t1', words)
    const disclosures = useNativeChatDisclosures()
    return (
      <NativeChatDisclosureContext.Provider value={disclosures}>
        {ended ? (
          <NativeChatReasoningRow
            message={{ ...message, state: 'completed', completedAt: 6_040 }}
            markdown={words}
          />
        ) : (
          foot(thinkingOn(message, words))
        )}
      </NativeChatDisclosureContext.Provider>
    )
  }
  const { rerender } = render(<Turn ended={false} />)
  const button = screen.getByRole('button', { name: 'Thinking', expanded: false })
  expect(screen.queryByText(/Then by bed/)).toBeNull()
  fireEvent.click(button)
  pass(1_000)
  expect(screen.getByText(/Then by bed/)).toBeTruthy()

  rerender(<Turn ended />)
  expect(screen.getByRole('button', { expanded: true }).textContent).toBe('Thought for 6s')
  expect(screen.getByText(/Then by bed/)).toBeTruthy()
})
