// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeChatMessageList } from './NativeChatMessageList'
import { TooltipProvider } from '@/components/ui/tooltip'
import { NativeChatUserMessageRow } from './messages/rows/NativeChatUserMessageRow'
import type { NativeChatLiveSession } from './session/terminal/read/native-chat-live-session-contract'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type { NativeChatDeliveryNotice } from './messages/rows/NativeChatMessageRow'
import type { AgentType } from '../../../../shared/agent-status/contracts/agent-status-types'
import { structuredAgentSessionDeliveryNotices } from './session/structured/delivery/structured-agent-session-delivery-notices'
import { agentJournalSubmissionKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'

import { useRef, useState, useSyncExternalStore } from 'react'
import type * as VirtualizerApi from '@tanstack/react-virtual'
import { createDesktopStructuredAgentSessionMessageProjection } from './conversation/projection/structured-agent-session-message-projection'
import type { NativeChatMessageListHandle } from './messages/actions/use-native-chat-reveal-latest'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  addNativeChatPendingAttachment,
  settleNativeChatPendingAttachment
} from './attachments/chips/native-chat-pending-attachment-cache'
import { useNativeChatStructuredComposerSend } from './composer/submit/use-native-chat-structured-composer-send'
import {
  sendStructuredAgentSessionMessage,
  resetStructuredAgentSessionSendsForTests
} from './session/structured/delivery/structured-agent-session-message-sender'
import {
  getStructuredAgentSessionPendingSends,
  subscribeToStructuredAgentSessionPendingSends
} from './session/structured/delivery/structured-agent-session-pending-sends'
import { updateNativeChatComposerDraft } from './drafts/native-chat-composer-draft-store'
import type { StructuredAgentSessionSendBody } from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'

const fake = vi.hoisted(() => ({ admitted: vi.fn() }))
vi.mock('./session/structured/delivery/structured-agent-session-send-dispatch', () => ({
  dispatchStructuredAgentSessionSend: fake.admitted
}))

// Happy DOM has no layout. Give the real virtualizer a deterministic viewport rectangle.
vi.mock('@tanstack/react-virtual', async (load) => {
  const actual = await load<typeof VirtualizerApi>()
  const rect = { width: 600, height: 240 }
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

// The window is active: these checks cover Waiting, not the New divider's away state.
vi.mock('@/lib/window-activity/use-window-active', () => ({
  useWindowActive: (enabled: boolean) => enabled
}))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

let clock = 0
function row(id: string, role: NativeChatMessage['role'], text: string): NativeChatMessage {
  clock += 1
  return { id, role, source: 'transcript', timestamp: clock, blocks: [{ type: 'text', text }] }
}

function list(
  agent: AgentType,
  messages: NativeChatMessage[],
  isWorking: boolean,
  deliveryNotices?: ReadonlyMap<string, NativeChatDeliveryNotice>,
  activityText?: string,
  ref?: React.Ref<NativeChatMessageListHandle>
): React.JSX.Element {
  const session: NativeChatLiveSession = {
    messages,
    agent,
    sessionId: 's1',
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
        ref={ref}
        runtimeContext={null}
        session={session}
        isWorking={isWorking}
        expandSignal={false}
        deliveryNotices={deliveryNotices}
        turnActivity={activityText ? { kind: 'description', text: activityText } : null}
      />
    </TooltipProvider>
  )
}

const sent = row('ask', 'user', 'Fix the parser.')
const sending = new Map<string, NativeChatDeliveryNotice>([[sent.id, { sending: true }]])

function activity(): string | null {
  return document.querySelector('[data-native-chat-turn-activity]')?.textContent ?? null
}

it.each([
  ['claude', 'Claude'],
  ['codex', 'Codex']
] as const)('waits on %s from Send until its first output', (agent, name) => {
  // The first frame after Send: the host has not heard of the turn yet.
  const view = render(list(agent, [sent], false, sending))
  expect(activity()).toBe(`Waiting for ${name}…`)
  expect(screen.queryByText('Sending…')).toBeNull()

  view.rerender(list(agent, [sent], true))
  expect(activity()).toBe(`Waiting for ${name}…`)

  view.rerender(list(agent, [sent, row('reply', 'assistant', 'Looking.')], true))
  expect(activity()).toBe('Working…')
})

it('keeps every row of a sent message in place while the host takes it and starts the turn', () => {
  // Starts at the real time: the shared clock keeps its last reading from the tests before.
  vi.useFakeTimers()
  const row = () => document.querySelector('[data-native-chat-message-author="user"]')
  const tail = () => document.querySelector('[data-native-chat-turn-activity]')
  const foot = () => document.querySelector('[data-native-chat-turn-foot="live"]')
  const clock = () => foot()?.querySelector('[data-native-chat-step-seconds]')
  // The first frame after Send, the host's receipt, then its running turn.
  const view = render(list('codex', [sent], false, sending))
  const first = { row: row(), tail: tail(), foot: foot(), clock: clock() }
  expect(first.row).toBeTruthy()
  expect(first.tail).toBeTruthy()
  expect(first.clock?.textContent).toBe('0s')
  // The status line is the turn's only one: no bar stands under the message to come or go.
  expect(document.querySelector('[data-native-chat-turn-status]')).toBeNull()

  const removed: Node[] = []
  const observer = new MutationObserver((records) => {
    removed.push(...records.flatMap((record) => [...record.removedNodes]))
  })
  observer.observe(view.container, { childList: true, subtree: true })
  // The clock does not run until the host has the message.
  act(() => vi.advanceTimersByTime(4_000))
  expect(clock()?.textContent).toBe('0s')
  for (const [isWorking, notices] of [
    [true, sending],
    [true, undefined]
  ] as const) {
    view.rerender(list('codex', [sent], isWorking, notices))
    expect({ row: row(), tail: tail(), foot: foot(), clock: clock() }).toEqual(first)
    expect(document.querySelector('[data-native-chat-turn-status]')).toBeNull()
    expect(clock()?.textContent).toBe('0s')
    expect(activity()).toBe('Waiting for Codex…')
  }
  removed.push(...observer.takeRecords().flatMap((record) => [...record.removedNodes]))
  observer.disconnect()
  expect(removed).toEqual([])
  act(() => vi.advanceTimersByTime(2_000))
  expect(clock()?.textContent).toBe('2s')
})

it('drops the opening status line with a refused send, leaving no worked time', () => {
  const view = render(list('codex', [sent], false, sending))
  expect(document.querySelector('[data-native-chat-turn-foot]')).toBeTruthy()
  view.rerender(list('codex', [sent], false, new Map([[sent.id, { text: "Couldn't send" }]])))
  expect(document.querySelector('[data-native-chat-turn-foot]')).toBeNull()
  expect(document.querySelector('[data-native-chat-turn-status]')).toBeNull()
})

function userRow(deliveryNotice: NativeChatDeliveryNotice): React.JSX.Element {
  return (
    <TooltipProvider>
      <NativeChatUserMessageRow
        message={sent}
        markdown="Fix the parser."
        prose={[]}
        rowRef={{ current: null }}
        onRefolded={() => {}}
        deliveryNotice={deliveryNotice}
      />
    </TooltipProvider>
  )
}

it('shows a failed send its error and no spinner, and a send in flight no Sending…', () => {
  render(list('claude', [sent], false, new Map([[sent.id, { text: "Couldn't send" }]])))
  expect(activity()).toBeNull()
  cleanup()

  render(userRow({ text: "Couldn't send" }))
  expect(screen.getByText("Couldn't send")).toBeTruthy()
  cleanup()

  render(userRow({ sending: true }))
  expect(screen.getByText('Fix the parser.')).toBeTruthy()
  expect(screen.queryByText('Sending…')).toBeNull()
})

it('waits on the agent for a queued message only once it is dispatched', () => {
  const working = [sent, row('reply', 'assistant', 'Looking.')]
  // Queued messages are cards outside the transcript; the running turn keeps its Working.
  const view = render(list('claude', working, true))
  expect(activity()).toBe('Working…')

  const queued = row('next', 'user', 'Then the docs.')
  view.rerender(
    list('claude', [...working, queued], false, new Map([[queued.id, { sending: true }]]))
  )
  expect(activity()).toBe('Waiting for Claude…')
})

it('keeps waiting through system notes, and yields to live activity', () => {
  const note = row('note', 'system', 'Retrying after a rate limit.')
  const view = render(list('claude', [sent, note], true))
  expect(activity()).toBe('Waiting for Claude…')

  view.rerender(list('claude', [sent], true, undefined, 'Reading parser.ts'))
  expect(activity()).toBe('Reading parser.ts')
})

it('keeps a running turn Working when a later message failed or waits behind it', () => {
  const working = [sent, row('reply', 'assistant', 'Looking.')]
  const view = render(list('claude', working, true))
  expect(activity()).toBe('Working…')

  const unsent: NativeChatMessage = { ...row('lost', 'user', 'Then the docs.'), unsent: true }
  view.rerender(list('claude', [...working, unsent], true))
  expect(activity()).toBe('Working…')

  const echo: NativeChatMessage = { ...row('pending:1', 'user', 'Then.'), pendingSend: 'queued' }
  view.rerender(list('codex', [...working, echo], true))
  expect(activity()).toBe('Working…')
})

it('waits on the agent for an opening send the host holds until dispatch', () => {
  const held: NativeChatMessage = { ...row('opening', 'user', 'Fix the parser.'), queued: true }
  render(list('codex', [row('old', 'user', 'Hi.'), row('hi', 'assistant', 'Hi.'), held], true))
  expect(activity()).toBe('Waiting for Codex…')
})

it('never waits on a terminal echo whose write went unconfirmed', () => {
  const answered = [row('next', 'user', 'Next.'), row('reply2', 'assistant', 'On it.')]
  const lost: NativeChatMessage = {
    ...row('pending:1', 'user', 'First try.'),
    pendingSend: 'active'
  }
  const view = render(list('claude', [...answered, lost], true))
  expect(activity()).toBe('Working…')

  // The same echo while its send is in flight is what the line waits on.
  view.rerender(list('claude', [...answered, lost], false, new Map([[lost.id, { sending: true }]])))
  expect(activity()).toBe('Waiting for Claude…')
})

function submission(state: AgentJournalSubmission['dispatchState'], reason: string | null) {
  return {
    clientMessageId: 'c1',
    fence: 1,
    payloadFingerprint: 'f',
    dispatchState: state,
    providerItemId: null,
    reason,
    submittedAt: 1,
    resolvedAt: state === 'pending' ? null : 2
  } satisfies AgentJournalSubmission
}

it('keeps waiting once the host has the write and before its first run or output', () => {
  const recorded = row(agentJournalSubmissionKey('c1'), 'user', 'Fix the parser.')
  const notices = structuredAgentSessionDeliveryNotices({
    pending: [],
    submissions: [submission('pending', null)],
    agentName: 'Claude',
    startFailures: []
  })
  // The host recorded the send and has not reported a run yet.
  render(list('claude', [recorded], false, notices))
  expect(activity()).toBe('Waiting for Claude…')
})

it('drops Waiting and keeps the failure on the message when the send is refused', () => {
  const recorded = row(agentJournalSubmissionKey('c1'), 'user', 'Fix the parser.')
  const notices = structuredAgentSessionDeliveryNotices({
    pending: [],
    submissions: [submission('rejected', 'The agent did not answer in time.')],
    agentName: 'Claude',
    startFailures: []
  })
  const notice = notices.get(recorded.id)
  expect(notice?.text).toBeTruthy()
  const view = render(list('claude', [recorded], false, notices))
  expect(activity()).toBeNull()
  // Still refused while another turn works: that turn keeps its own label.
  const earlier = [row('first', 'user', 'Hi.'), row('hi', 'assistant', 'Hi.')]
  view.rerender(list('claude', [...earlier, recorded], true, notices))
  expect(activity()).toBe('Working…')
  cleanup()
  render(userRow(notice!))
  expect(screen.getByText(notice!.text!)).toBeTruthy()
})

it.each([false, true])(
  'echoes and pins the submit with an attachment pending: %s',
  async (withImage) => {
    vi.useFakeTimers()
    const sessionId = 'outgoing-test'
    const scope = 'agent-session:outgoing-test'
    const text = 'Check the release screenshot.'
    const id = 'pasted-image'
    const previewUrl = 'data:image/png;base64,iVBORw0KGgo='
    const path = '/attachments/paste.png'
    const mark = submission('pending', null)
    type Admission = { body: StructuredAgentSessionSendBody; clientMessageId: string }
    let acknowledge: ((entry: Admission) => void) | undefined
    fake.admitted.mockReset()
    fake.admitted.mockImplementation((entry: Admission) => {
      setTimeout(() => acknowledge?.(entry), 850)
      return { clientMessageId: entry.clientMessageId, outcome: new Promise(() => {}) }
    })
    updateNativeChatComposerDraft(scope, { text, images: [] }, 'immediate')
    if (withImage) {
      addNativeChatPendingAttachment(scope, { id, path: '', pending: true })
    }
    const previous = { ...row('before', 'system', 'Review is ready.'), timestamp: 0 }
    const project = createDesktopStructuredAgentSessionMessageProjection()
    function Screen() {
      const ref = useRef<NativeChatMessageListHandle>(null)
      const [journal, setJournal] = useState<AgentJournalRenderItem[]>([])
      const [submissions, setSubmissions] = useState<AgentJournalSubmission[]>([])
      const [draft, setDraft] = useState(text)
      acknowledge = ({ body, clientMessageId }) => {
        setSubmissions([{ ...mark, clientMessageId }])
        setJournal([
          {
            itemId: agentJournalSubmissionKey(clientMessageId),
            observedAt: Date.now(),
            sequence: 1,
            revision: 1,
            body
          }
        ])
      }
      const pending = useSyncExternalStore(
        (listener) => subscribeToStructuredAgentSessionPendingSends(sessionId, listener),
        () => getStructuredAgentSessionPendingSends(sessionId)
      )
      const send = useNativeChatStructuredComposerSend({
        agent: 'codex',
        draftScopeKey: scope,
        imageAttachments: withImage ? [{ id, path: '', pending: true, previewUrl }] : [],
        structuredTransport: {
          takesPendingAttachments: true,
          capturePresentation: () => () => true,
          send: (prompt, images, request) => {
            const sent = sendStructuredAgentSessionMessage({
              ...request,
              sessionId,
              target: { kind: 'local' },
              text: prompt,
              attachments: images.map(({ path, previewUrl }) => ({
                path,
                previewUri: previewUrl ?? ''
              }))
            })
            return Boolean(sent)
          },
          dispatchCommand: vi.fn(),
          optionsSurface: {
            getSnapshot: () => [],
            subscribe: () => () => {},
            invokeAction: vi.fn(),
            setOption: vi.fn()
          },
          optionSnapshot: [],
          onError: vi.fn(),
          onSubmitted: () => ref.current?.revealLatest(),
          runtime: 'local',
          runtimeEnvironmentId: null,
          sessionId
        },
        isComposing: () => false,
        classifySend: () => 'chat',
        clearSkillOrigin: () => {},
        setDraft: (value) => {
          setDraft(value)
          updateNativeChatComposerDraft(scope, { text: value }, 'immediate')
        },
        setCaret: () => {}
      })
      const messages = project(journal, pending, submissions)
      return (
        <>
          <input aria-label="Draft" value={draft} readOnly />
          <button onClick={() => void send(draft)}>Send</button>
          {list(
            'codex',
            [previous, ...messages],
            journal.length > 0,
            structuredAgentSessionDeliveryNotices({
              pending,
              submissions,
              agentName: 'Codex',
              startFailures: []
            }),
            undefined,
            ref
          )}
        </>
      )
    }
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(600)
    const height = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute('data-native-chat-scroll') ? 240 : 42
      })
    try {
      const view = render(<Screen />)
      const viewport = view.container.querySelector<HTMLElement>('[data-native-chat-scroll]')!
      const outgoing = () =>
        viewport.querySelector('[data-native-chat-row-key^="message:submission:"]') ??
        screen.queryByText(text)?.closest('[data-native-chat-row-key]')
      Object.defineProperties(viewport, {
        clientHeight: { value: 240 },
        clientWidth: { value: 600 },
        scrollHeight: { get: () => 700 + (outgoing() ? 140 : 0) + (activity() ? 22 : 0) },
        scrollTo: {
          value: (options: ScrollToOptions) => {
            viewport.scrollTop = options.top ?? 0
          }
        }
      })
      viewport.scrollTop = 50
      const distanceFromBottom = () =>
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
      const message = outgoing()
      const img = message?.querySelector('img')
      expect({
        row: Boolean(message),
        words: viewport.textContent?.includes(text),
        pending: getStructuredAgentSessionPendingSends(sessionId).length,
        waiting: activity()
      }).toEqual({ row: true, words: true, pending: 1, waiting: 'Waiting for Codex…' })
      expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Draft' }).value).toBe('')
      expect(activity()).toBe('Waiting for Codex…')
      expect(distanceFromBottom()).toBe(0)
      if (withImage) {
        expect(img?.getAttribute('src')).toBe(previewUrl)
        expect(fake.admitted).not.toHaveBeenCalled()
        setTimeout(() => settleNativeChatPendingAttachment(scope, id, path), 650)
        await act(() => vi.advanceTimersByTimeAsync(649))
        expect(fake.admitted).not.toHaveBeenCalled()
        expect(outgoing()).toBe(message)
        expect(distanceFromBottom()).toBe(0)
        await act(() => vi.advanceTimersByTimeAsync(1))
      }
      expect(fake.admitted).toHaveBeenCalledTimes(1)
      await act(() => vi.advanceTimersByTimeAsync(850))
      expect(screen.getAllByText(text)).toHaveLength(1)
      expect(outgoing()).toBe(message)
      expect(outgoing()?.querySelector('img')).toBe(img)
      expect(activity()).toBe('Waiting for Codex…')
      expect(distanceFromBottom()).toBe(0)
    } finally {
      cleanup()
      resetStructuredAgentSessionSendsForTests()
      width.mockRestore()
      height.mockRestore()
      vi.useRealTimers()
    }
  }
)
