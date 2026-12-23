// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UnifiedGroupRow } from '@/components/bots/UnifiedGroupRow'
import { useAppStore } from '@/store'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import type { BotItem } from '../../../../shared/bots/bot-items'
import {
  ServerMessageIdSchema,
  type ActiveAgentRunView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { resetChatClientStoreForTest } from '../people/chat-client-store'
import {
  ALICE,
  ALICE_BOT,
  BOB,
  BOB_BOT,
  CHAT,
  chatMessage,
  DISCUSSION,
  discussionDelegation,
  GROUP
} from '../people/delegations/discussion-test-data'
import { liveDelegationIds, markLiveDelegations } from './conversation-agent-runs'
import { useConversationMessageTarget } from './conversation-open-target'
import {
  buildConversationSidebarItems,
  countConversationSidebarStatuses
} from './conversation-sidebar-tree-model'
import { ConversationHomeBody } from './ConversationHomeBody'
import {
  ConversationHomeActiveRunsSection,
  selectConversationHomeActiveWorkingRuns
} from './ConversationHomeActiveRunsSection'
import {
  delegationPanelBucket,
  fuseDelegationsWithBotItems,
  groupsWithLiveDelegations
} from './delegation-panel-fusion'

const ASKED = chatMessage(1, '@Marketing plan the **launch**')

const run = (runId: string, overrides: Partial<ActiveAgentRunView> = {}): ActiveAgentRunView => ({
  runId,
  conversationId: CHAT,
  botId: BOB_BOT,
  ownerAccountId: BOB,
  state: 'working',
  startedAt: 1_000,
  stepLabel: 'Working',
  triggerMessageId: ASKED.serverId,
  ...overrides
})
const waitingTalk = (): DelegationView => discussionDelegation({}, { state: 'requested' })
const closedTalk = (): DelegationView =>
  discussionDelegation({ phase: 'closed', outcome: 'concluded' }, { state: 'done' })

const panelRuns = (
  rawActiveRuns: ActiveAgentRunView[],
  delegations: DelegationView[] = []
): string[] =>
  selectConversationHomeActiveWorkingRuns({
    conversationId: CHAT,
    rawActiveRuns,
    botMembers: GROUP.botMembers,
    filterBotIds: null,
    needsYouOnly: false,
    workingBotItems: [],
    delegations
  }).map(({ runId }) => runId)

const sidebarItems = (
  activeRuns: ActiveAgentRunView[],
  delegations: DelegationView[] = [],
  messages: MessageView[] = []
) =>
  buildConversationSidebarItems({
    origin: { kind: 'group', accountId: ALICE, originId: CHAT, conversationId: CHAT },
    threads: [],
    associatedTabs: [],
    activeRuns,
    delegations,
    botMembers: GROUP.botMembers,
    messages,
    tabStatuses: new Map(),
    isConversationActive: true,
    activeAssociatedTabId: null,
    activeThreadId: null
  })

describe('runs that get a row of their own', () => {
  it('does not head live replies with the same words as the tasks listed under them', () => {
    const heading = (aboveWorkingItems: boolean): string | undefined => {
      const { container } = render(
        <TooltipProvider>
          <ConversationHomeActiveRunsSection
            runs={[run('one')]}
            resolveBotName={() => 'Marketing'}
            aboveWorkingItems={aboveWorkingItems}
          />
        </TooltipProvider>
      )
      return container.querySelector('section')?.firstElementChild?.textContent ?? undefined
    }
    expect(heading(false)).toBe('In progress')
    expect(heading(true)).toBe('Replying')
  })

  it('leaves a run to the discussion it names, or else to the open one its bot takes part in', () => {
    const named = run('turn', { delegationId: DISCUSSION })
    const mention = run('mention', { delegationId: null })
    for (const talk of [waitingTalk(), discussionDelegation()]) {
      expect(panelRuns([mention, named], [talk])).toEqual([])
      const items = sidebarItems([mention, named], [talk])
      expect(items.map(({ kind }) => kind)).toEqual(['delegation'])
      expect(countConversationSidebarStatuses(items, 0)).toMatchObject({ working: 1, waiting: 0 })
    }
    // Once it closed, only the run that names it is its own.
    expect(panelRuns([mention, named], [closedTalk()])).toEqual(['mention'])
  })

  it('keeps work a delegation does not stand for', () => {
    const plain = discussionDelegation({}, { discussion: null, state: 'accepted' })
    const asker = run('asker', { botId: ALICE_BOT })
    expect(panelRuns([asker, run('target')], [plain])).toEqual(['asker'])
    expect(panelRuns([run('target')], [{ ...plain, state: 'asked_back' }])).toEqual(['target'])
    const paused = discussionDelegation({ phase: 'paused', pauseReason: 'owner' })
    expect(panelRuns([run('target')], [paused])).toEqual(['target'])
  })

  it('shows one bot once, by its latest working run', () => {
    const runs = [
      run('old'),
      run('new', { startedAt: 2_000 }),
      run('queued', { state: 'queued', startedAt: 3_000 }),
      run('gone', { state: 'offline', startedAt: 4_000 }),
      run('other', { botId: ALICE_BOT })
    ]
    expect(panelRuns(runs)).toEqual(['new', 'other'])
    const items = sidebarItems(runs)
    expect(items.map(({ id }) => id)).toEqual(['run:new', 'run:other'])
    expect(countConversationSidebarStatuses(items, 0)).toMatchObject({ working: 2, waiting: 0 })
  })

  it('names the bot and what it was asked', () => {
    expect(sidebarItems([run('one')], [], [ASKED])[0]).toMatchObject({
      botName: 'Marketing',
      task: 'plan the launch',
      stepLabel: 'Working'
    })
  })

  it('has a delegation, and the item that waits on it, say its bot is at work', () => {
    const talk = waitingTalk()
    const [live] = markLiveDelegations([talk], liveDelegationIds([run('one')], [talk]))
    expect(delegationPanelBucket(talk, ALICE)).toBe('waiting')
    expect(delegationPanelBucket(live!, ALICE)).toBe('working')
    expect(liveDelegationIds([run('one', { state: 'queued' })], [talk])).toEqual([])

    const links: BotItem['links'] = [{ kind: 'delegation', ref: DISCUSSION }]
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: grouping reads only these.
    const item = { uid: 'item', status: 'waiting', wait: { text: 'Marketing' }, links } as BotItem
    const groups = groupsWithLiveDelegations(
      {
        needs_you: [],
        working: [],
        waiting: [item],
        planned: [],
        snoozed: [],
        stale: [],
        closed: []
      },
      fuseDelegationsWithBotItems([live!], [item], ALICE).delegationByItemUid
    )
    expect(groups.waiting).toEqual([])
    expect(groups.working).toMatchObject([{ uid: 'item', status: 'working', wait: null }])
  })
})

describe('opening a sidebar row of the conversation that is already open', () => {
  const jump = vi.fn()

  async function show(runs: ActiveAgentRunView[], delegations: DelegationView[] = []) {
    const ok = (value: unknown) => vi.fn(async () => ({ ok: true, value }))
    const history = ok({ messages: [ASKED], hasMore: false, nextBeforeSequence: null })
    Object.assign(window, {
      api: {
        chat: {
          snapshot: async () => ({
            status: 'ready',
            accountId: ALICE,
            conversationsByPeer: {},
            groups: [GROUP],
            activeAgentRunsByConversation: { [CHAT]: runs },
            revision: 1
          }),
          onChanged: () => () => {},
          listDelegations: ok(delegations),
          getDelegation: ok({ delegation: delegations[0], events: [], steering: [], comments: [] }),
          listDiscussionEvents: ok([]),
          history,
          groupHistory: history
        }
      }
    })
    resetChatClientStoreForTest()
    const origin = {
      kind: 'group' as const,
      accountId: ALICE,
      originId: CHAT,
      conversationId: CHAT
    }
    useAppStore.getState().toggleConversationSidebarExpanded(conversationOriginKey(origin))
    const onSelect = vi.fn()
    const Transcript = (): null => {
      useConversationMessageTarget(CHAT, [ASKED], jump)
      return null
    }
    const view = render(
      <TooltipProvider>
        <UnifiedGroupRow
          group={GROUP}
          accountId={ALICE}
          localBots={[]}
          isActive
          onSelect={onSelect}
          onManageMembers={() => {}}
        />
        <Transcript />
        <ConversationHomeBody
          tabScopeKey={`group:${CHAT}`}
          scopeKind="group"
          scopeId={CHAT}
          conversationId={CHAT}
          accountId={ALICE}
          title="Launch"
          subtitle=""
          avatar={null}
          memberBots={[]}
          botMembers={GROUP.botMembers}
          resolvePersonName={(id) => id}
          personOf={(id) => ({ name: id, avatarUrl: null })}
          resolveBotName={(id) => id}
        />
      </TooltipProvider>
    )
    const child = (id: string) =>
      view.container.querySelector<HTMLElement>(`[data-conversation-sidebar-child="${id}"]`)
    return { ...view, child, onSelect }
  }

  beforeEach(() => {
    jump.mockReset()
    useAppStore.setState(useAppStore.getInitialState(), true)
  })
  afterEach(() => {
    cleanup()
    resetChatClientStoreForTest()
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('brings a run forward in the panel and goes to the message it answers', async () => {
    const view = await show([run('one', { stepLabel: 'Reading files' }), run('two')])
    await waitFor(() => expect(view.child('run:two')).not.toBeNull())
    expect(view.child('run:one')).toBeNull()
    expect(view.child('run:two')!.textContent).toMatch(/^Marketing.*Working$/)
    expect(
      view.container.querySelector<HTMLElement>('[data-conversation-status-working]')?.textContent
    ).toBe('1')
    expect(useAppStore.getState().rightSidebarOpen).toBe(false)

    for (const times of [1, 2]) {
      act(() => view.child('run:two')!.focus())
      fireEvent.click(view.child('run:two')!)
      expect(view.onSelect).toHaveBeenCalledTimes(times)
      expect(useAppStore.getState()).toMatchObject({
        rightSidebarOpen: true,
        rightSidebarTab: 'bot-activity'
      })
      expect(document.activeElement).toBe(
        view.container.querySelector('[data-conversation-home-active-run="two"]')
      )
      await waitFor(() => expect(jump).toHaveBeenCalledTimes(times))
    }
    expect(jump).toHaveBeenLastCalledWith(ASKED.clientId)
  })

  it('opens the discussion a row stands for', async () => {
    const view = await show([run('one')], [waitingTalk()])
    const id = `delegation:${DISCUSSION}`
    await waitFor(() => expect(view.child(id)?.dataset.childStatus).toBe('working'))
    expect(view.child('run:one')).toBeNull()
    await waitFor(() =>
      expect(
        view.container.querySelector('[data-delegation-panel-bucket="working"]')
      ).not.toBeNull()
    )
    expect(view.container.querySelector('[data-conversation-home-active-runs]')).toBeNull()

    fireEvent.click(view.child(id)!)
    expect(view.container.querySelector('[data-delegation-item]')).not.toBeNull()
    expect(jump).not.toHaveBeenCalled()
  })

  it('finds no message for a run whose trigger is not shown', async () => {
    const elsewhere = ServerMessageIdSchema.parse('0193a600-1122-7000-8abc-0011223345ff')
    const view = await show([run('one', { triggerMessageId: elsewhere })])
    await waitFor(() => expect(view.child('run:one')).not.toBeNull())
    fireEvent.click(view.child('run:one')!)
    expect(useAppStore.getState().rightSidebarOpen).toBe(true)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(jump).not.toHaveBeenCalled()
  })
})
