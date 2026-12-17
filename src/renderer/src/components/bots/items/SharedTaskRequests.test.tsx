// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NativeChatMessageList } from '@/components/native-chat/NativeChatMessageList'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as catalog from '@/lib/bot-catalog'
import * as catalogSnapshot from '@/lib/bot-catalog-snapshot'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import * as rpc from '@/runtime/rpc/calls/runtime-rpc-call'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import type { SharedTaskView } from '../../../../../shared/bots/shared-task-approval'
import * as itemOpen from './bot-item-open'
import { openTaskNotice, SharedTaskLink } from './SharedTaskLink'
import { SharedTaskRequests } from './SharedTaskRequests'
import { resetSharedTaskRequestsStore } from './shared-task-requests-store'

const coordinatorBot = makeTestBot({
  id: 'bot-coordinator',
  name: 'Coordinator',
  hostId: 'local',
  chatSessionId: 'sess-coordinator'
})

const specialistBot = makeTestBot({
  id: 'bot-specialist',
  name: 'Specialist',
  hostId: 'local',
  chatSessionId: 'sess-specialist'
})

function makeSharedView(overrides?: {
  waiting?: boolean
  answered?: boolean
  answerText?: string
  ended?: 'replaced' | 'skipped' | 'closed' | null
}): SharedTaskView {
  return {
    id: 'task:uid-origin:uid-mirror',
    kind: 'handoff',
    origin: {
      uid: 'uid-origin',
      botId: specialistBot.id,
      chatId: specialistBot.chatSessionId!,
      number: 18,
      name: specialistBot.name,
      title: 'Push cover branch'
    },
    mirror: {
      uid: 'uid-mirror',
      botId: coordinatorBot.id,
      chatId: coordinatorBot.chatSessionId!,
      sessionId: coordinatorBot.chatSessionId!,
      number: 42,
      name: coordinatorBot.name,
      title: 'Coordinate release'
    },
    question: {
      event: 101,
      eventId: 'e101',
      askedAt: 1_700_000_000_000,
      context: 'Branch cover-fix is ready to push.',
      intent: 'decision',
      waiting: overrides?.waiting ?? true,
      ended: overrides?.ended ?? null,
      lines: [
        {
          question: 'Approve pushing cover-fix?',
          options: [{ label: 'Approve push', recommended: true }, { label: 'Decline' }],
          answered: overrides?.answered ?? false,
          ...(overrides?.answerText ? { answerText: overrides.answerText } : {})
        }
      ]
    }
  }
}

beforeEach(() => {
  resetSharedTaskRequestsStore()
})

afterEach(() => {
  cleanup()
  resetSharedTaskRequestsStore()
  vi.restoreAllMocks()
})

describe('SharedTaskRequests cross-surface sync', () => {
  it('keeps peer mail navigable without presenting an owner answer', async () => {
    const view = makeSharedView()
    delete view.question
    vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue({ tasks: [view], approvals: [] })
    const screen = render(
      <TooltipProvider>
        <SharedTaskRequests bot={coordinatorBot} itemUid="uid-mirror" />
      </TooltipProvider>
    )
    expect(await screen.findByRole('button', { name: /Specialist.*#18/ })).toBeTruthy()
    expect(screen.queryAllByRole('button')).toHaveLength(1)
    expect(screen.container.querySelector('[data-shared-question]')).toBeNull()
  })

  it('groups reciprocal task links without losing the pending question', async () => {
    const view = makeSharedView()
    const reverse: SharedTaskView = {
      id: 'reverse',
      kind: 'reference',
      origin: view.mirror,
      mirror: view.origin
    }
    vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue({ tasks: [reverse, view], approvals: [] })
    const screen = render(
      <TooltipProvider>
        <SharedTaskRequests bot={coordinatorBot} itemUid="uid-mirror" />
      </TooltipProvider>
    )
    expect(await screen.findByRole('button', { name: 'Approve push' })).toBeTruthy()
    expect(screen.getAllByText(/Related task/)).toHaveLength(1)
    expect(screen.queryByText(/Original task|Mirrored in/)).toBeNull()
  })

  it('answers a mirrored request from coordinator task and immediately syncs coordinator chat', async () => {
    let currentView = makeSharedView({ waiting: true, answered: false })
    const answerCalls: unknown[] = []

    vi.spyOn(rpc, 'callRuntimeRpc').mockImplementation(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub returns the exact response shapes for the mocked RPC methods.
      (async (_target, method, params) => {
        if (method === 'bots.items.owner.sharedRequests') {
          return { tasks: [currentView], approvals: [] }
        }
        if (method === 'bots.items.owner.answerSharedQuestion') {
          answerCalls.push(params)
          currentView = makeSharedView({
            waiting: false,
            answered: true,
            answerText: 'Approve push'
          })
          return { status: 'answered', eventId: 'e102' }
        }
        throw new Error(`Unexpected RPC: ${method}`)
      }) as typeof rpc.callRuntimeRpc
    )

    const { getByTestId } = render(
      <TooltipProvider>
        <div>
          <div data-testid="coord-task">
            <SharedTaskRequests bot={coordinatorBot} itemUid="uid-mirror" />
          </div>
          <div data-testid="coord-chat">
            <SharedTaskRequests
              sessionId={coordinatorBot.chatSessionId!}
              referencedNumbers={[18]}
            />
          </div>
        </div>
      </TooltipProvider>
    )

    const task = within(getByTestId('coord-task'))
    const chat = within(getByTestId('coord-chat'))
    await chat.findByRole('button', { name: '1 decision needed Review' })
    expect(chat.queryByText('Approve pushing cover-fix?')).toBeNull()
    expect(chat.queryByRole('textbox')).toBeNull()
    fireEvent.click(task.getByRole('button', { name: 'Approve push' }))

    await waitFor(() => {
      expect(answerCalls).toEqual([
        {
          itemUid: 'uid-origin',
          event: 101,
          line: 0,
          option: 0
        }
      ])
    })

    expect(await task.findByText('Answered · Approve push')).toBeTruthy()
    expect(task.queryByRole('button', { name: 'Approve push' })).toBeNull()
    await waitFor(() => expect(getByTestId('coord-chat').childElementCount).toBe(0))
  })

  it('docks one entry outside the live transcript and follows the first unanswered task', async () => {
    const first = makeSharedView()
    first.question?.lines.push({ question: 'Use the draft?', answered: true, options: [] })
    const second = makeSharedView()
    second.id = 'chat:second'
    second.origin = { ...second.origin, uid: 'second', number: 19 }
    second.mirror = { ...second.mirror, uid: '', number: 0 }
    const unrelated = makeSharedView()
    unrelated.id = 'other-chat'
    unrelated.origin = { ...unrelated.origin, uid: 'other' }
    unrelated.mirror = { ...unrelated.mirror, chatId: 'other', sessionId: 'other' }
    const closed = makeSharedView({ waiting: false, ended: 'closed' })
    closed.id = 'closed'
    closed.origin = { ...closed.origin, uid: 'closed' }
    const openItem = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
    vi.spyOn(catalog, 'openBotHome').mockReturnValue(true)
    vi.spyOn(catalogSnapshot, 'readHostBots').mockReturnValue([coordinatorBot, specialistBot])
    vi.spyOn(rpc, 'callRuntimeRpc').mockImplementation(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the two RPCs used by this chat and task navigation are stubbed.
      (async (_target, method, params) => {
        if (method === 'bots.items.owner.sharedRequests') {
          return {
            tasks: [unrelated, closed, first, { ...first, id: 'duplicate' }, second],
            approvals: []
          }
        }
        if (
          method === 'bots.items.owner.show' &&
          typeof params === 'object' &&
          params &&
          'item' in params
        ) {
          return { item: { uid: params.item, owner: { botId: specialistBot.id } } }
        }
        throw new Error(`Unexpected RPC: ${method}`)
      }) as typeof rpc.callRuntimeRpc
    )

    const sessionId = coordinatorBot.chatSessionId!
    const { container, findByRole, queryByText } = render(
      <TooltipProvider>
        <NativeChatMessageList
          botHome={{
            bot: coordinatorBot,
            sessionId,
            live: false,
            firstScreen: null,
            firstKickoffId: null,
            send: async () => false,
            sendBlockedReason: () => undefined
          }}
          runtimeContext={{ target: { kind: 'local' }, worktreeId: null, worktreePath: null }}
          session={{
            sessionId,
            agent: coordinatorBot.agent,
            status: 'ready',
            readPhase: 'ready',
            hasMore: false,
            loadingEarlier: false,
            olderHistoryGeneration: 0,
            loadEarlier: async () => 'applied',
            messages: [
              {
                id: 'plan',
                role: 'assistant',
                source: 'transcript',
                timestamp: 0,
                blocks: [
                  {
                    type: 'tool-call',
                    name: 'update_plan',
                    input: { plan: [{ step: 'Review the changes', status: 'in_progress' }] }
                  }
                ]
              },
              {
                id: 'latest',
                role: 'user',
                source: 'transcript',
                timestamp: 1,
                blocks: [{ type: 'text', text: 'What changed?' }]
              }
            ]
          }}
          isWorking
          expandSignal={false}
          turnActivity={{ kind: 'description', text: 'Drafting a response' }}
        />
      </TooltipProvider>
    )
    const entry = await findByRole('button', { name: '2 decisions needed Review' })
    const transcript = container.querySelector('[data-native-chat-scroll]')!
    expect(transcript.contains(entry)).toBe(false)
    expect(
      container.querySelector('[data-worker-dock-chip], [data-native-chat-background-tasks]')
    ).toBeNull()
    expect(within(container).queryByRole('button', { name: /Tasks/ })).toBeNull()
    expect(transcript.querySelector('[data-native-chat-window]')).toBeTruthy()
    expect(transcript.textContent).toContain('Drafting a response')
    expect(container.querySelector('[data-shared-chat-request], [data-shared-question]')).toBeNull()
    fireEvent.click(entry)
    await waitFor(() => expect(openItem).toHaveBeenCalledWith(specialistBot, 'uid-origin'))

    first.question = makeSharedView({ waiting: false, answered: true }).question
    emitBotsChangedWindowEvent('local', { kinds: ['items'] })
    fireEvent.click(await findByRole('button', { name: '1 decision needed Review' }))
    await waitFor(() => expect(openItem).toHaveBeenLastCalledWith(specialistBot, 'second'))
    second.question = makeSharedView({ waiting: false, answered: true }).question
    emitBotsChangedWindowEvent('local', { kinds: ['items'] })
    await waitFor(() => expect(queryByText(/decisions? needed/i)).toBeNull())
    expect(queryByText(/Answered/)).toBeNull()
    expect(container.querySelector('[data-shared-chat-request], [data-shared-question]')).toBeNull()
  })

  it('keeps connector approval cards in Activity and Tasks without adding a chat decision', async () => {
    vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue({
      tasks: [makeSharedView({ answered: true, waiting: false })],
      approvals: [
        {
          id: 'approval',
          botId: coordinatorBot.id,
          connectorId: 'github',
          action: 'comment',
          payload: {},
          summary: 'Post a release note',
          status: 'pending',
          createdAt: 1
        }
      ]
    })

    const { findAllByRole, getAllByRole, getByTestId } = render(
      <>
        <SharedTaskRequests pendingFor={null} />
        <SharedTaskRequests pendingFor={coordinatorBot.id} />
        <div data-testid="chat">
          <SharedTaskRequests sessionId={coordinatorBot.chatSessionId!} />
        </div>
      </>
    )
    expect(await findAllByRole('button', { name: 'Approve once' })).toHaveLength(2)
    expect(getAllByRole('button', { name: 'Decline' })).toHaveLength(2)
    expect(getByTestId('chat').childElementCount).toBe(0)
  })

  it('syncs immediately when the specialist task is answered elsewhere (via bots:changed)', async () => {
    let currentView = makeSharedView({ waiting: true, answered: false })
    vi.spyOn(rpc, 'callRuntimeRpc').mockImplementation(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub returns the exact sharedRequests payload shape.
      (async (_target, method) => {
        if (method === 'bots.items.owner.sharedRequests') {
          return { tasks: [currentView], approvals: [] }
        }
        throw new Error(`Unexpected RPC: ${method}`)
      }) as typeof rpc.callRuntimeRpc
    )

    const { findByRole, findByText } = render(
      <TooltipProvider>
        <SharedTaskRequests bot={coordinatorBot} itemUid="uid-mirror" />
      </TooltipProvider>
    )
    await findByRole('button', { name: 'Approve push' })

    // Simulate the owner answering directly in the specialist task or Needs you inbox.
    currentView = makeSharedView({
      waiting: false,
      answered: true,
      answerText: 'Decline'
    })
    emitBotsChangedWindowEvent('local', {
      kinds: ['items'],
      itemUids: { [specialistBot.id]: ['uid-origin'] }
    })

    expect(await findByText('Answered · Decline')).toBeTruthy()
  })

  it('disables/hides reply controls on replaced or stale mirrored requests', async () => {
    const replaced = makeSharedView({ waiting: false, answered: false, ended: 'replaced' })
    vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue({ tasks: [replaced], approvals: [] })

    const { findByText, queryByRole } = render(
      <TooltipProvider>
        <SharedTaskRequests bot={coordinatorBot} itemUid="uid-mirror" />
      </TooltipProvider>
    )
    expect(await findByText('Replaced by a newer question')).toBeTruthy()
    expect(queryByRole('button', { name: 'Approve push' })).toBeNull()
  })
})

describe('SharedTaskLink and openTaskNotice', () => {
  it('opens the target specialist task on click and degrades to unavailable when missing', async () => {
    const openHome = vi.spyOn(catalog, 'openBotHome').mockReturnValue(true)
    const openItem = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
    vi.spyOn(catalogSnapshot, 'readHostBots').mockReturnValue([coordinatorBot, specialistBot])

    let exists = true
    vi.spyOn(rpc, 'callRuntimeRpc').mockImplementation(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub returns the exact bots.items.owner.show payload shape.
      (async (_target, method) => {
        if (method === 'bots.items.owner.show') {
          if (!exists) {
            throw new Error('not_found')
          }
          return {
            item: {
              uid: 'uid-origin',
              number: 18,
              owner: { botId: specialistBot.id, name: specialistBot.name },
              status: 'needs_you',
              chat: { id: specialistBot.chatSessionId!, kind: 'home', title: null, gone: false },
              question: { eventId: 'e101', text: 'Approve pushing cover-fix?' }
            }
          }
        }
        return { tasks: [], approvals: [] }
      }) as typeof rpc.callRuntimeRpc
    )

    const view = makeSharedView()
    const { getByRole, findByText } = render(<SharedTaskLink view={view} side="origin" />)
    fireEvent.click(getByRole('button', { name: /Specialist.*#18/ }))

    await waitFor(() => {
      expect(openHome).toHaveBeenCalledWith(specialistBot)
      expect(openItem).toHaveBeenCalledWith(specialistBot, 'uid-origin')
    })

    // Valid notification click opens the specialist task directly.
    const openedNotice = await openTaskNotice({
      botId: specialistBot.id,
      uid: 'uid-origin',
      questionId: 'e101'
    })
    expect(openedNotice).toBe(true)

    // Stale questionId on notification click is ignored cleanly.
    const staleNotice = await openTaskNotice({
      botId: specialistBot.id,
      uid: 'uid-origin',
      questionId: 'e999'
    })
    expect(staleNotice).toBe(false)

    // When target task disappears, link degrades cleanly to unavailable text.
    exists = false
    fireEvent.click(getByRole('button', { name: /Specialist.*#18/ }))
    expect(await findByText('Task unavailable')).toBeTruthy()
  })
})
