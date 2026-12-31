// @vitest-environment happy-dom
// A direct chat's background updates as its transcript draws them: one strip, opened by a click, by a
// jump to a row inside it, and by Find.
import { createRef } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type * as VirtualizerApi from '@tanstack/react-virtual'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type {
  NativeChatMessage,
  NativeChatSubagentGroupBlock
} from '../../../../shared/native-chat/native-chat-types'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { OrchestrationSessionWorker } from '../../../../shared/orchestration-session-workers'
import type { NativeChatMessageListHandle } from './messages/actions/use-native-chat-reveal-latest'
import { NativeChatMessageList } from './NativeChatMessageList'
import { NativeChatWorkersContext } from './native-chat-workers-context'
import {
  NativeChatViewTabContext,
  releaseNativeChatViewTabs
} from './pane/ownership/native-chat-view-memory'
import type { NativeChatLiveSession } from './session/terminal/read/native-chat-live-session-contract'
import { NativeChatToolRunWindowProvider } from './tools/runs/native-chat-tool-run-window-context'

// Happy DOM has no layout. Give the real virtualizer a deterministic viewport rectangle.
vi.mock('@tanstack/react-virtual', async (load) => {
  const actual = await load<typeof VirtualizerApi>()
  const rect = { width: 600, height: 600 }
  return {
    ...actual,
    useVirtualizer: (options: Parameters<typeof actual.useVirtualizer>[0]) =>
      actual.useVirtualizer({
        ...options,
        initialRect: rect,
        observeElementRect: (_instance, notify) => {
          notify(rect)
          return () => {}
        }
      })
  }
})

vi.mock('@/lib/window-activity/use-window-active', () => ({
  useWindowActive: (enabled: boolean) => enabled
}))

const TAB = { tabId: 'tab-1', worktreeId: 'wt-1', conversation: 'chat' }
beforeEach(() => {
  useAppStore.setState({
    unifiedTabsByWorktree: {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these checks read only a tab's id.
      [TAB.worktreeId]: [{ id: TAB.tabId } as Tab]
    }
  })
})
afterEach(() => {
  cleanup()
  releaseNativeChatViewTabs([TAB.tabId])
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
  timestamp: 1,
  blocks: [{ type: 'text', text }],
  ...extra
})

const report = (
  id: string,
  sender: string,
  text: string,
  address = `term_${id}`
): NativeChatMessage =>
  row(id, 'user', text, {
    from: {
      kind: 'agent',
      senders: [
        {
          party: { address, terminalHandle: address, knotportSessionId: null },
          name: sender,
          relation: 'worker'
        }
      ],
      orchestration: null
    }
  })

const messages = [
  row('you', 'user', 'Watch the three branches.'),
  row('ok', 'assistant', 'Watching.'),
  report('m1', 'Quill', 'The parser branch is green.'),
  report('m2', 'Harbor', 'The search branch needs a rebase.'),
  report('m3', 'Pip', 'The docs branch is merged.')
]

const quill: OrchestrationSessionWorker = {
  dispatchId: 'd-quill',
  taskId: 't1',
  runId: 'run',
  title: 'Parser branch',
  agent: 'claude',
  state: 'completed',
  liveness: 'exited',
  host: 'local',
  worktreeId: null,
  address: 'term_quill',
  paneKey: null,
  chatSessionId: null,
  startedAt: 0,
  settledAt: 2
}
const quillWorkers = [quill]

function chat(
  query: string,
  ref?: React.Ref<NativeChatMessageListHandle>,
  rows: NativeChatMessage[] = messages,
  sessionId = 's1',
  settled?: {
    turns: ReadonlyMap<string, { startedAt: number; workedSeconds: number }>
    openSubagent: (agentId: string | null) => void
  }
): React.JSX.Element {
  const session: NativeChatLiveSession = {
    messages: rows,
    agent: 'claude',
    sessionId,
    status: 'ready',
    readPhase: 'ready',
    hasMore: false,
    loadingEarlier: false,
    olderHistoryGeneration: 0,
    loadEarlier: async () => 'applied'
  }
  return (
    <NativeChatViewTabContext value={TAB}>
      <TooltipProvider>
        <NativeChatToolRunWindowProvider isVisible find={{ isOpen: query !== '', query }}>
          <NativeChatWorkersContext value={quillWorkers}>
            <NativeChatMessageList
              ref={ref}
              runtimeContext={null}
              session={session}
              isWorking={false}
              settledTurns={settled?.turns}
              subagentView={settled && { agentId: null, open: settled.openSubagent }}
              expandSignal={false}
              turnActivity={null}
            />
          </NativeChatWorkersContext>
        </NativeChatToolRunWindowProvider>
      </TooltipProvider>
    </NativeChatViewTabContext>
  )
}

const strip = () => document.querySelector('[data-native-chat-bot-fold]')
const toggle = () => screen.getByRole('button', { name: /^3 updates/ })

it('shows three updates as one line, which opens into each of them in order', () => {
  render(chat(''))
  expect(strip()?.querySelector('[data-native-chat-bot-fold-count]')?.textContent).toBe('3 updates')
  expect(strip()?.querySelector('[data-native-chat-bot-fold-line]')?.textContent).toBe(
    'Pip: The docs branch is merged.'
  )
  expect(screen.queryByText(/needs a rebase/)).toBeNull()
  fireEvent.click(toggle())
  const members = [...document.querySelectorAll('[data-native-chat-bot-fold-member]')]
  expect(members.map((member) => member.getAttribute('data-native-chat-bot-fold-member'))).toEqual([
    'm1',
    'm2',
    'm3'
  ])
  expect(members[1]?.textContent).toContain('The search branch needs a rebase.')
})

it('opens on the update a jump lands on', () => {
  const list = createRef<NativeChatMessageListHandle>()
  render(chat('', list))
  expect(toggle().getAttribute('aria-expanded')).toBe('false')
  act(() => list.current!.revealFindRow('m2'))
  expect(toggle().getAttribute('aria-expanded')).toBe('true')
  expect(document.querySelector('[data-native-chat-bot-fold-member="m2"]')).not.toBeNull()
})

it("counts one worker's two updates as two, and a jump lands on the first of them", () => {
  const list = createRef<NativeChatMessageListHandle>()
  const rows = [
    ...messages.slice(0, 2),
    report('q1', 'Quill', 'The parser branch is green.', 'term_quill'),
    report('q2', 'Quill', 'The parser branch is merged.', 'term_quill')
  ]
  render(chat('', list, rows))
  expect(strip()?.querySelector('[data-native-chat-bot-fold-count]')?.textContent).toBe('2 updates')
  act(() => list.current!.revealFindRow('q1'))
  const first = document.querySelector('[data-native-chat-bot-fold-member="q1"]')
  expect(first?.textContent).toContain('The parser branch is green.')
  expect(document.querySelector('[data-native-chat-bot-fold-member="q2"]')?.textContent).toContain(
    'The parser branch is merged.'
  )
})

it('draws every update on its own row while Find has a query, and folds them again after', async () => {
  const view = render(chat(''))
  expect(strip()).not.toBeNull()
  await act(async () => view.rerender(chat('rebase')))
  expect(strip()).toBeNull()
  expect(document.body.textContent).toContain('The search branch needs a rebase.')
  await act(async () => view.rerender(chat('')))
  expect(strip()).not.toBeNull()
  expect(toggle().getAttribute('aria-expanded')).toBe('false')
})

it("gathers a settled turn's updates under its time, and opens its subagent from there", () => {
  const first = row('s1', 'assistant', 'Reading the lint rules.', { agentId: 'lint' })
  const roster: NativeChatSubagentGroupBlock = {
    type: 'subagent-group',
    groupId: 'g',
    agents: [{ id: 'docs', label: 'Docs check', state: 'completed' }]
  }
  const rows = [
    messages[0]!,
    row('n1', 'assistant', 'Looking at the docs.'),
    row('group', 'system', '', { blocks: [roster] }),
    first,
    row('step', 'assistant', '', {
      blocks: [{ type: 'tool-call', name: 'Read', callId: 'c', input: {}, state: 'completed' }]
    }),
    row('reply', 'assistant', 'All three are in.')
  ].map((message, index) => ({ ...message, timestamp: index + 1 }))
  const turns = new Map([['you', { startedAt: 0, workedSeconds: 48 }]])
  const openSubagent = vi.fn()
  render(chat('', undefined, rows, 's1', { turns, openSubagent }))
  const bar = document.querySelector('[data-native-chat-turn-status]')!
  const reply = screen.getByText('All three are in.')
  const follows = Node.DOCUMENT_POSITION_FOLLOWING
  expect(document.querySelectorAll('[data-native-chat-bot-fold]')).toHaveLength(1)
  expect(bar.compareDocumentPosition(strip()!) & follows).toBe(follows)
  expect(strip()!.compareDocumentPosition(reply) & follows).toBe(follows)
  fireEvent.click(screen.getByRole('button', { name: /^2 updates/ }))
  expect(
    [...document.querySelectorAll('[data-native-chat-bot-fold-member]')].map((member) =>
      member.getAttribute('data-native-chat-bot-fold-member')
    )
  ).toEqual(['group', 'subagent-head:lint'])
  fireEvent.click(screen.getByRole('button', { name: 'Open Subagent' }))
  expect(openSubagent).toHaveBeenCalledWith('lint')
  // Opening the turn puts each back where it came.
  fireEvent.click(bar)
  expect(strip()).toBeNull()
})

const toggles = () => screen.getAllByRole('button', { name: /^\d updates/ })
const opened = () => toggles().map((button) => button.getAttribute('aria-expanded'))

it('stays open when the question between two strips is answered, whichever was open', () => {
  const asked = row('asked', 'user', 'Is the search branch worth it?')
  const above = [report('a1', 'Quill', 'Started.'), report('a2', 'Harbor', 'Started.')]
  const below = [report('b1', 'Quill', 'Halfway.'), report('b2', 'Harbor', 'Halfway.')]
  const apart = [...above, asked, ...below]
  const together = [...above, ...below]
  const view = render(chat('', undefined, apart))
  fireEvent.click(toggles()[1]!)
  expect(opened()).toEqual(['false', 'true'])
  view.rerender(chat('', undefined, together))
  expect(opened()).toEqual(['true'])
  // It is one strip now: closing it closes what either had been.
  fireEvent.click(toggles()[0]!)
  expect(opened()).toEqual(['false'])
  view.rerender(chat('', undefined, [...together, report('b3', 'Pip', 'Done.')]))
  expect(opened()).toEqual(['false'])
})

it('keeps what was open to its own chat, and through a search', async () => {
  const at = (sessionId: string, query = '') => chat(query, undefined, messages, sessionId)
  const view = render(at('first'))
  fireEvent.click(toggle())
  expect(opened()).toEqual(['true'])
  await act(async () => view.rerender(at('first', 'rebase')))
  expect(strip()).toBeNull()
  await act(async () => view.rerender(at('first')))
  expect(opened()).toEqual(['true'])
  // Another chat whose rows share these ids, as a fork's do.
  await act(async () => view.rerender(at('second')))
  expect(opened()).toEqual(['false'])
  await act(async () => view.rerender(at('first')))
  expect(opened()).toEqual(['true'])
})

it('leaves a jump behind in the chat it was made in', async () => {
  const list = createRef<NativeChatMessageListHandle>()
  const view = render(chat('', list, messages, 'first'))
  act(() => list.current!.revealFindRow('m2'))
  expect(opened()).toEqual(['true'])
  await act(async () => view.rerender(chat('', list, messages, 'second')))
  expect(opened()).toEqual(['false'])
})
