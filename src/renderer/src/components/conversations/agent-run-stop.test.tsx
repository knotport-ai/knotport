// @vitest-environment happy-dom
// Stopping a bot's run from each place that shows it, as the app wires them.
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BotGroupDelegationList } from '@/components/bots/BotGroupDelegationList'
import { UnifiedGroupRow } from '@/components/bots/UnifiedGroupRow'
import { UnifiedGroupTranscript } from '@/components/bots/UnifiedGroupTranscript'
import { useAppStore } from '@/store'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { ActiveAgentRunView, ChatResult } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import { resetChatClientStoreForTest } from '../people/chat-client-store'
import {
  ALICE,
  BOB,
  BOB_BOT,
  CAROL,
  CHAT,
  chatMessage,
  DISCUSSION,
  discussionDelegation,
  GROUP
} from '../people/delegations/discussion-test-data'
import { canStopAgentRun } from '../people/use-stop-agent-run'
import { ConversationHomeBody } from './ConversationHomeBody'
import { delegationBotPhase } from './delegation-bot-run'
import { delegationReasonWords } from './delegation-failure-words'

const ASKED = chatMessage(1, '@Marketing plan the launch', { senderId: ALICE })
const run = (overrides: Partial<ActiveAgentRunView> = {}): ActiveAgentRunView => ({
  runId: 'one',
  conversationId: CHAT,
  botId: BOB_BOT,
  ownerAccountId: BOB,
  state: 'working',
  startedAt: 1_000,
  stepLabel: 'Reading files',
  triggerMessageId: ASKED.serverId,
  requesterAccountId: ALICE,
  ...overrides
})
const handoff = (overrides: Partial<DelegationView> = {}): DelegationView => ({
  ...discussionDelegation({}, { purpose: 'handoff', state: 'requested', ...overrides }),
  discussion: null
})

const cancelAgentRun = vi.fn<(args: unknown) => Promise<ChatResult<void>>>()
let publish: (runs: ActiveAgentRunView[]) => void = () => {}

function serve(
  runs: ActiveAgentRunView[],
  { viewer = ALICE, delegations = [] }: { viewer?: AccountId; delegations?: DelegationView[] } = {}
): void {
  const ok = (value: unknown) => vi.fn(async () => ({ ok: true, value }))
  const history = ok({ messages: [ASKED], hasMore: false, nextBeforeSequence: null })
  const snapshotOf = (active: ActiveAgentRunView[], revision: number) => ({
    status: 'ready',
    accountId: viewer,
    conversationsByPeer: {},
    groups: [GROUP],
    activeAgentRunsByConversation: { [CHAT]: active },
    revision
  })
  Object.assign(window, {
    api: {
      chat: {
        snapshot: async () => snapshotOf(runs, 1),
        onChanged: (listener: (event: unknown) => void) => {
          publish = (next) =>
            listener({ snapshot: snapshotOf(next, 2), touchedConversationIds: [CHAT] })
          return () => {}
        },
        listDelegations: ok(delegations),
        listDiscussionEvents: ok([]),
        history,
        groupHistory: history,
        cancelAgentRun
      }
    }
  })
  resetChatClientStoreForTest()
}

function showSidebarAndPanel(viewer: AccountId = ALICE) {
  const origin = { kind: 'group' as const, accountId: viewer, originId: CHAT, conversationId: CHAT }
  useAppStore.getState().toggleConversationSidebarExpanded(conversationOriginKey(origin))
  const onSelect = vi.fn()
  const view = render(
    <TooltipProvider>
      <UnifiedGroupRow
        group={GROUP}
        accountId={viewer}
        localBots={[]}
        isActive
        onSelect={onSelect}
        onManageMembers={() => {}}
      />
      <ConversationHomeBody
        tabScopeKey={`group:${CHAT}`}
        scopeKind="group"
        scopeId={CHAT}
        conversationId={CHAT}
        accountId={viewer}
        title="Launch"
        subtitle=""
        avatar={null}
        memberBots={[]}
        botMembers={GROUP.botMembers}
        resolvePersonName={(id) => id}
        personOf={(id) => ({ name: id, avatarUrl: null })}
        resolveBotName={() => 'Marketing'}
      />
    </TooltipProvider>
  )
  return { ...view, onSelect }
}

function showTranscript(runs: ActiveAgentRunView[]) {
  return render(
    <TooltipProvider>
      <UnifiedGroupTranscript
        group={GROUP}
        accountId={ALICE}
        localBots={[]}
        messages={[ASKED]}
        activeRuns={runs}
        delegations={[]}
        onReply={vi.fn()}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
      />
    </TooltipProvider>
  )
}

const stopIn = (container: HTMLElement, selector: string): HTMLButtonElement | null =>
  container.querySelector(`${selector} [data-stop-agent-run="one"]`)

beforeEach(() => {
  cancelAgentRun.mockReset()
  cancelAgentRun.mockResolvedValue({ ok: true, value: undefined })
  useAppStore.setState(useAppStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  resetChatClientStoreForTest()
  vi.restoreAllMocks()
})

describe('who may stop a run', () => {
  const may = (
    viewerAccountId: AccountId,
    entry: Partial<ActiveAgentRunView> = {},
    recentMessages = [ASKED]
  ) =>
    canStopAgentRun({
      run: run(entry),
      viewerAccountId,
      groupMembers: GROUP.members,
      recentMessages
    })

  it('is its bot’s owner, whoever asked, and those who run the group', () => {
    expect(may(ALICE)).toBe(true)
    expect(may(BOB)).toBe(true)
    expect(may(CAROL)).toBe(true)
    expect(may(ALICE, { requesterAccountId: CAROL })).toBe(false)
  })

  it('goes by the message where the run does not yet say who asked', () => {
    expect(may(ALICE, { requesterAccountId: null })).toBe(true)
    expect(may(ALICE, { requesterAccountId: null }, [])).toBe(false)
  })
})

describe('Stop in the sidebar and the right panel', () => {
  it.each([
    ['sidebar', '[data-conversation-sidebar-subtree]'],
    ['right panel', '[data-conversation-home-active-runs]']
  ])('stops the run from the %s without opening it', async (_place, selector) => {
    serve([run()])
    const view = showSidebarAndPanel()
    await waitFor(() => expect(stopIn(view.container, selector)).not.toBeNull())
    const button = stopIn(view.container, selector)!
    expect(button.getAttribute('aria-label')).toBe('Stop Marketing')
    expect(button.closest('[data-conversation-sidebar-child]')).toBeNull()

    let settle: (result: ChatResult<void>) => void = () => {}
    cancelAgentRun.mockReturnValue(new Promise((resolve) => (settle = resolve)))
    fireEvent.click(button)
    expect(cancelAgentRun).toHaveBeenCalledExactlyOnceWith({ conversationId: CHAT, runId: 'one' })
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-label')).toBe('Stopping Marketing…')
    expect(view.onSelect).not.toHaveBeenCalled()

    act(() => publish([]))
    await act(async () => settle({ ok: true, value: undefined }))
    await waitFor(() => expect(stopIn(view.container, selector)).toBeNull())
  })

  it('is not offered to someone the server would refuse', async () => {
    serve([run({ requesterAccountId: CAROL })])
    const view = showSidebarAndPanel()
    await waitFor(() =>
      expect(view.container.querySelector('[data-conversation-home-active-run]')).not.toBeNull()
    )
    expect(view.container.querySelector('[data-stop-agent-run]')).toBeNull()
  })
})

describe('Stop on the Working row', () => {
  it('says why it could not stop, and can be tried again', async () => {
    const said = vi.spyOn(toast, 'error').mockReturnValue('id')
    cancelAgentRun.mockResolvedValue({ ok: false, error: { kind: 'unreachable' } })
    serve([run()])
    const view = showTranscript([run()])
    await waitFor(() => expect(stopIn(view.container, '[data-agent-run-progress]')).not.toBeNull())
    const button = stopIn(view.container, '[data-agent-run-progress]')!
    fireEvent.click(button)
    await waitFor(() => expect(said).toHaveBeenCalledTimes(1))
    expect(button.disabled).toBe(false)
  })

  it('stays in sight on a run whose computer went away', async () => {
    const stalled = run({ leaseExpiresAt: Date.now() - 60_000 })
    serve([stalled])
    const view = showTranscript([stalled])
    await waitFor(() => expect(stopIn(view.container, '[data-agent-run-offline]')).not.toBeNull())
    expect(view.container.querySelector('[data-agent-run-progress]')).toBeNull()
    expect(
      stopIn(view.container, '[data-agent-run-offline]')!.parentElement!.className
    ).not.toContain('opacity-0')
  })
})

describe('a delegation to a bot in a group', () => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the two ids say which chat it is.
  const placeGroup = { id: GROUP.id, folderWorkspaceId: 'launch' } as unknown as BotGroup
  const show = () =>
    render(
      <TooltipProvider>
        <BotGroupDelegationList placeGroup={placeGroup} bots={[]} />
      </TooltipProvider>
    )

  it('stops the run that names it, not another run of the bot', async () => {
    serve([run({ runId: 'other' }), run({ delegationId: DISCUSSION })], {
      delegations: [handoff()]
    })
    const view = show()
    await waitFor(() =>
      expect(view.container.querySelector('[data-delegation-stop-bot]')).not.toBeNull()
    )
    expect(view.container.textContent).toContain('Reading files')
    fireEvent.click(view.container.querySelector('[data-delegation-stop-bot]')!)
    await waitFor(() =>
      expect(cancelAgentRun).toHaveBeenCalledExactlyOnceWith({ conversationId: CHAT, runId: 'one' })
    )
  })

  it('does not claim work nobody has picked up', async () => {
    serve([run({ runId: 'other' })], { delegations: [handoff()] })
    const view = show()
    await waitFor(() =>
      expect(view.container.textContent).toContain("Waiting for the bot's computer")
    )
    expect(view.container.querySelector('[data-delegation-stop-bot]')).toBeNull()
  })

  it('tells waiting for approval, a lost computer and work apart', () => {
    const phase = (entry: Partial<ActiveAgentRunView>) =>
      delegationBotPhase({ state: 'requested' }, run(entry))
    expect(phase({ state: 'queued' })).toBe('waiting-for-host')
    expect(phase({ state: 'offline' })).toBe('host-offline')
    expect(phase({ leaseExpiresAt: Date.now() - 60_000 })).toBe('host-offline')
    expect(phase({ stepLabel: 'Waiting for owner approval' })).toBe('waiting-for-approval')
    expect(phase({})).toBe('working')
  })

  it('says the service’s reasons in the reader’s language and a person’s as written', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the key matters here.
    const t = ((key: string) => key) as never
    expect(delegationReasonWords("The bot's owner did not approve in time.", t)).toBe(
      'conversations.delegation.reason.approvalTimeout'
    )
    expect(delegationReasonWords('Too busy', t)).toBe('Too busy')
  })
})
