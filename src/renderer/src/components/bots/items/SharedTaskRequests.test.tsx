// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
          options: [
            { label: 'Approve push', recommended: true },
            { label: 'Decline' }
          ],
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

    const { getAllByRole, findAllByText } = render(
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

    // Both coordinator task and coordinator chat render the live mirrored question and buttons.
    await waitFor(() => {
      expect(getAllByRole('button', { name: 'Approve push' })).toHaveLength(2)
    })

    // Click "Approve push" in the coordinator task surface.
    fireEvent.click(getAllByRole('button', { name: 'Approve push' })[0]!)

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

    // Both surfaces immediately sync to show "Answered · Approve push" with buttons gone.
    const settledStatuses = await findAllByText('Answered · Approve push')
    expect(settledStatuses).toHaveLength(2)
    expect(document.querySelectorAll('button')).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ textContent: 'Approve push' })])
    )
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
      kind: 'items',
      byBot: { [specialistBot.id]: ['uid-origin'] }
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
