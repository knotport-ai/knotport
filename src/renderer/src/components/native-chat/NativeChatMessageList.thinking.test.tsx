// @vitest-environment happy-dom
// A turn's thoughts as its transcript draws them: the one under way in the line at the turn's foot,
// ended ones as how long they took.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionLatestTurn } from '../../../../shared/agent-session/agent-session-wire'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { NativeChatMessageList } from './NativeChatMessageList'
import type { NativeChatLiveSession } from './session/terminal/read/native-chat-live-session-contract'

vi.mock('@/lib/window-activity/use-window-active', () => ({
  useWindowActive: (enabled: boolean) => enabled
}))

/** The host's clock, which runs well behind this client's. */
const HOST_START = 50_000
const CLIENT_NOW = 9_000_000

let chats = 0
let sessionId = ''
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: CLIENT_NOW })
  sessionId = `thinking-${(chats += 1)}`
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const row = (
  id: string,
  role: NativeChatMessage['role'],
  text: string,
  extra: Partial<NativeChatMessage> = {}
): NativeChatMessage => ({
  id,
  role,
  source: 'transcript',
  timestamp: HOST_START,
  blocks: [{ type: 'text', text }],
  ...extra
})
const ended = (id: string, text: string, from: number, seconds: number) =>
  row(id, 'reasoning', text, {
    state: 'completed',
    timestamp: from,
    completedAt: from + seconds * 1000
  })

const prompt = row('ask', 'user', 'Sort the planting list by date.')
const first = ended('t1', 'Weigh the frost dates first. Then the beds.', HOST_START, 4)
const open = row('t2', 'reasoning', 'Compare the two lists. Bed 4 differs.', {
  state: 'running',
  timestamp: HOST_START + 18_000
})
const items: AgentJournalRenderItem[] = [
  {
    itemId: 't2',
    observedAt: HOST_START + 18_000,
    sequence: 9,
    revision: 1,
    body: { kind: 'message', role: 'reasoning', state: 'running', blocks: [] }
  }
]
const latestTurn: AgentSessionLatestTurn = {
  itemId: 'turn',
  observedAt: HOST_START,
  turn: { turnId: 't', state: 'running', startedAt: HOST_START }
}

const endedTurn: AgentSessionLatestTurn = {
  ...latestTurn,
  turn: { ...latestTurn.turn, state: 'completed', completedAt: HOST_START + 30_000 }
}

function list(
  messages: NativeChatMessage[],
  thinking = false,
  isWorking = true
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
        journalItems={thinking ? items : []}
        journalLatestTurn={isWorking ? latestTurn : endedTurn}
        isWorking={isWorking}
        workingStartedAt={CLIENT_NOW - 30_000}
        expandSignal={false}
      />
    </TooltipProvider>
  )
}

const timer = () => document.querySelector('[data-native-chat-thinking-for]')
const thoughtRows = () =>
  [...document.querySelectorAll('[data-native-chat-thought]')].map((line) => line.textContent)

it('counts the thought under way in the foot, where it opens, and gives it no row', () => {
  render(list([prompt, open], true))
  // Counted from the thought's own start, not the turn's, whatever the two clocks say.
  expect(timer()?.textContent).toBe('Thinking for 12s')
  expect(timer()?.getAttribute('aria-hidden')).toBe('true')
  expect(thoughtRows()).toEqual([])
  expect(screen.queryByText(/Compare the two lists/)).toBeNull()

  fireEvent.click(document.querySelector('[data-native-chat-foot-thought]')!)
  expect(document.body.textContent).toContain('Bed 4 differs.')
})

it('says how long ended thoughts took, those in one pause together, and opens to all of them', () => {
  const second = ended('t2', 'Compare the two lists. Bed 4 differs.', HOST_START + 18_000, 8)
  render(list([prompt, first, second]))
  expect(thoughtRows()).toEqual(['Thought for 12s'])
  expect(document.body.textContent).not.toContain('Weigh the frost dates')
  fireEvent.click(screen.getByRole('button', { name: 'Thought for 12s' }))
  expect(document.body.textContent).toContain('Then the beds.')
  expect(document.body.textContent).toContain('Bed 4 differs.')
})

it('keeps a thought opened in the foot open in its row once it ends', () => {
  const { rerender } = render(list([prompt, open], true))
  fireEvent.click(document.querySelector('[data-native-chat-foot-thought]')!)
  const done = ended('t2', 'Compare the two lists. Bed 4 differs.', HOST_START + 18_000, 8)
  const reply = row('reply', 'assistant', 'Bed 4 is the only difference.', {
    state: 'running',
    timestamp: HOST_START + 26_000
  })
  rerender(list([prompt, done, reply]))
  const thought = screen.getByRole('button', { name: 'Thought for 8s' })
  expect(thought.getAttribute('aria-expanded')).toBe('true')
})

describe('a thought the reader opened', () => {
  const footThought = () => document.querySelector('[data-native-chat-foot-thought]')!
  const thoughts = () => [...document.querySelectorAll('[data-native-chat-thought]')]
  const runs = () => [...document.querySelectorAll('[data-native-chat-tool-run-state]')]
  const done = ended('t2', 'Compare the two lists. Bed 4 differs.', HOST_START + 18_000, 8)
  const step = (id: string, at: number): NativeChatMessage => ({
    ...row(id, 'assistant', '', { timestamp: HOST_START + at }),
    blocks: [{ type: 'tool-call', name: 'Bash', callId: id, input: {}, state: 'completed' }]
  })
  const call = step('sort', 27_000)
  const reply = row('reply', 'assistant', 'Bed 4 is the only difference.', {
    timestamp: HOST_START + 28_000
  })
  /** Drawn while the thought is still under way. */
  const isBefore = (message: NativeChatMessage) => message !== done && message !== call
  const reads = (words: string) => document.body.textContent.includes(words)

  it.each([
    ['in the foot', () => fireEvent.click(footThought())],
    [
      'on its own line',
      (show: (messages: NativeChatMessage[]) => void) => {
        show([prompt, done])
        fireEvent.click(thoughts()[0]!)
      }
    ]
  ])('%s stays open as its turn ends', (_where, openIt) => {
    const { rerender } = render(list([prompt, open], true))
    openIt((messages) => rerender(list(messages)))
    expect(reads('Bed 4 differs.')).toBe(true)
    rerender(list([prompt, done, reply]))
    rerender(list([prompt, done, reply], false, false))
    expect(document.body.textContent).toContain('Worked for')
    expect(reads('Bed 4 differs.')).toBe(true)
  })

  it('stays open as it joins the thoughts before it and their turn ends', () => {
    const { rerender } = render(list([prompt, first, open], true))
    fireEvent.click(footThought())
    rerender(list([prompt, first, done, reply]))
    rerender(list([prompt, first, done, reply], false, false))
    expect(thoughtRows()).toEqual(['Thought for 12s'])
    expect(reads('Then the beds.')).toBe(true)
    expect(reads('Bed 4 differs.')).toBe(true)
  })

  it('folds with its turn once the reader closes it, on the line it joined too', () => {
    const { rerender } = render(list([prompt, first, open], true))
    fireEvent.click(footThought())
    rerender(list([prompt, first, done]))
    fireEvent.click(thoughts()[0]!)
    expect(reads('Bed 4 differs.')).toBe(false)
    rerender(list([prompt, first, done, reply], false, false))
    expect(reads('Bed 4 is the only difference.')).toBe(true)
    expect(thoughts()).toEqual([])
  })

  it.each([
    ['a call after it', [prompt, done, call]],
    ['a run before it', [prompt, step('read', 9_000), done]]
  ])(
    'stays open among the steps of a run it makes with %s, and as the turn ends',
    (_with, rows) => {
      const { rerender } = render(list([...rows.filter(isBefore), open], true))
      fireEvent.click(footThought())
      rerender(list(rows))
      expect(runs()).toHaveLength(1)
      expect(reads('Bed 4 differs.')).toBe(true)
      rerender(list([...rows, reply], false, false))
      expect(runs()).toHaveLength(1)
      expect(reads('Bed 4 differs.')).toBe(true)
    }
  )

  it.each([
    ['starts', [prompt, done, call]],
    ['ends', [prompt, step('read', 9_000), done]]
  ])('is put away with a run it %s, which stays closed and folds with its turn', (_at, rows) => {
    const { rerender } = render(list([...rows.filter(isBefore), open], true))
    fireEvent.click(footThought())
    rerender(list(rows))
    fireEvent.click(runs()[0]!)
    expect(runs()[0]!.getAttribute('aria-expanded')).toBe('false')
    const more = [...rows, step('move', 27_500)]
    rerender(list(more))
    expect(runs()[0]!.getAttribute('aria-expanded')).toBe('false')
    rerender(list([...more, reply], false, false))
    expect(runs()).toEqual([])
  })

  it('leaves the run it starts open as its turn ends, once closed inside it', () => {
    const { rerender } = render(list([prompt, done, call]))
    fireEvent.click(runs()[0]!)
    fireEvent.click(thoughts()[0]!)
    fireEvent.click(thoughts()[0]!)
    rerender(list([prompt, done, call, reply], false, false))
    expect(runs()).toHaveLength(1)
  })
})
