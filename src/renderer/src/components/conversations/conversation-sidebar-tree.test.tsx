// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PersonSidebarRow } from '@/components/people/PersonSidebarRow'
import { UnifiedGroupRow } from '@/components/bots/UnifiedGroupRow'
import { useAppStore } from '@/store'
import {
  clearPersistedConversationAssociatedTabs,
  conversationOriginKey
} from '@/store/slices/ui/conversation-associated-tabs'
import {
  BotIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema,
  type ActiveAgentRunView,
  type ChatChangedEvent,
  type ChatSnapshot,
  type GroupBotMemberView,
  type GroupConversationView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { resetChatClientStoreForTest } from '../people/chat-client-store'
import type { ContactView } from '../people/people-view-model'

const ME_ID = AccountIdSchema.parse('acct_self')
const RIYA_ID = AccountIdSchema.parse('acct_riya')
const ALEX_ID = AccountIdSchema.parse('acct_alex')
const DM_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const OTHER_DM_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334477')
const OTHER_GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334488')
const BOT_ID = BotIdSchema.parse('bot-nextknotport')

const CONTACT: ContactView = {
  id: RIYA_ID,
  name: 'Riya Patel',
  handle: '@riya',
  face: { kind: 'generated', seed: 'seed-riya' },
  presence: { kind: 'online' },
  agentsAllowed: true
}

const GROUP: GroupConversationView = {
  id: GROUP_ID,
  kind: 'group',
  title: 'C UFishAI & nextknotport',
  groupAvatarAsset: null,
  origin: 'native',
  syncState: 'synced',
  folderWorkspaceId: null,
  speakingMode: 'when_mentioned',
  closedAt: null,
  closedByAccountId: null,
  members: [
    {
      kind: 'person',
      accountId: ME_ID,
      displayName: 'Sam York',
      avatarUrl: null,
      role: 'owner',
      membershipState: 'active',
      lastDeliveredSequence: 0,
      lastReadSequence: 0,
      joinedAt: '2026-12-08T18:00:00Z',
      leftAt: null
    }
  ],
  botMembers: [],
  latestSequence: 1,
  deliveredSequence: 1,
  readSequence: 1,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: null,
  updatedAt: '2026-12-08T18:00:00Z'
}

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => []
}))

beforeEach(() => {
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
  resetChatClientStoreForTest()
})

afterEach(() => {
  cleanup()
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
  resetChatClientStoreForTest()
})

describe('Bot-style expandable task & sub-chat status tree in People & Groups sidebar', () => {
  it('keeps People DM row clean with zero chevrons or badges when empty, and expands linked sub-chats with live status when present', () => {
    const onOpen = vi.fn()
    const { container, rerender } = render(
      <TooltipProvider>
        <PersonSidebarRow contact={CONTACT} accountId={ME_ID} now={Date.now()} onOpen={onOpen} />
      </TooltipProvider>
    )

    // Empty state: zero clutter (no expand chevron, no status summary, no subtree).
    expect(container.querySelector('[data-conversation-expand-toggle]')).toBeNull()
    expect(container.querySelector('[data-conversation-status-summary]')).toBeNull()
    expect(container.querySelector('[data-conversation-sidebar-subtree]')).toBeNull()

    // Attach two associated tabs (one handoff + one sub-chat).
    act(() => {
      const store = useAppStore.getState()
      store.attachConversationTab(
        {
          id: 'tab-handoff-1',
          originKind: 'people',
          accountId: ME_ID,
          originId: RIYA_ID,
          conversationId: null,
          kind: 'agent-chat',
          title: 'nextknotport · Fix sidebar parity',
          worktreeId: 'folder:fw-nextknotport',
          tabId: 'agent-session:sess-1',
          sessionId: 'sess-1',
          agent: 'claude',
          botId: 'bot-nextknotport',
          botHostId: 'local',
          botName: 'nextknotport',
          source: 'handoff',
          inheritedContext: true,
          createdAt: 1,
          updatedAt: 1
        },
        { activate: false }
      )
      store.attachConversationTab(
        {
          id: 'tab-chat-2',
          originKind: 'people',
          accountId: ME_ID,
          originId: RIYA_ID,
          conversationId: null,
          kind: 'agent-chat',
          title: 'Codex chat',
          worktreeId: 'repo-1::/src/knotport',
          tabId: 'agent-session:sess-2',
          sessionId: 'sess-2',
          agent: 'codex',
          botId: null,
          botHostId: null,
          botName: null,
          source: 'new-chat',
          inheritedContext: false,
          createdAt: 2,
          updatedAt: 2
        },
        { activate: false }
      )
    })

    rerender(
      <TooltipProvider>
        <PersonSidebarRow contact={CONTACT} accountId={ME_ID} now={Date.now()} onOpen={onOpen} />
      </TooltipProvider>
    )

    // Status summary & expand chevron now appear.
    expect(container.querySelector('[data-conversation-status-summary]')).not.toBeNull()
    expect(
      container
        .querySelector('[data-conversation-status-waiting]')
        ?.getAttribute('data-conversation-status-waiting')
    ).toBe('2')
    const chevron = container.querySelector('[data-conversation-expand-toggle]')!
    expect(chevron).not.toBeNull()
    expect(chevron.getAttribute('aria-expanded')).toBe('false')

    // Expanding reveals both associated sub-chats without triggering row onOpen.
    fireEvent.click(chevron)
    expect(onOpen).not.toHaveBeenCalled()
    expect(chevron.getAttribute('aria-expanded')).toBe('true')
    const subtree = container.querySelector('[data-conversation-sidebar-subtree]')!
    expect(subtree).not.toBeNull()
    expect(screen.getByText('nextknotport · Fix sidebar parity')).toBeTruthy()
    expect(screen.getByText('Codex chat')).toBeTruthy()

    // Clicking a child sub-chat opens & focuses that exact tab inside the People DM workspace.
    const handoffChild = subtree.querySelector(
      '[data-conversation-sidebar-child="tab:tab-handoff-1"]'
    )!
    fireEvent.click(handoffChild)

    const state = useAppStore.getState()
    expect(state.activeView).toBe('contact-chat')
    expect(state.activeContactChat).toEqual({ accountId: ME_ID, personId: RIYA_ID })
    expect(state.activeAssociatedTabByConversation[`people:${ME_ID}:${RIYA_ID}`]).toBe(
      'tab-handoff-1'
    )
  })

  it('keeps Group row clean when empty, and expands linked handoff/sub-chat tabs with live status badges when present', () => {
    const onSelect = vi.fn()
    const { container, rerender } = render(
      <TooltipProvider>
        <UnifiedGroupRow
          group={GROUP}
          accountId={ME_ID}
          localBots={[]}
          isActive={false}
          onSelect={onSelect}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    expect(container.querySelector('[data-conversation-expand-toggle]')).toBeNull()
    expect(container.querySelector('[data-conversation-status-summary]')).toBeNull()

    act(() => {
      useAppStore.getState().attachConversationTab(
        {
          id: 'group-tab-1',
          originKind: 'group',
          accountId: ME_ID,
          originId: GROUP_ID,
          conversationId: GROUP_ID,
          kind: 'agent-chat',
          title: 'kordi · Verify v3 rollout',
          worktreeId: 'folder:fw-kordi',
          tabId: 'agent-session:sess-g1',
          sessionId: 'sess-g1',
          agent: 'claude',
          botId: 'bot-kordi',
          botHostId: 'local',
          botName: 'kordi',
          source: 'handoff',
          inheritedContext: true,
          createdAt: 1,
          updatedAt: 1
        },
        { activate: false }
      )
    })

    rerender(
      <TooltipProvider>
        <UnifiedGroupRow
          group={{ ...GROUP, needsYouCount: 2 }}
          accountId={ME_ID}
          localBots={[]}
          isActive={false}
          onSelect={onSelect}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    // Shows Bot-style needs-you badge + expand chevron.
    expect(
      container
        .querySelector('[data-conversation-status-needs-you]')
        ?.getAttribute('data-conversation-status-needs-you')
    ).toBe('2')
    expect(screen.getByText('2 need you')).toBeTruthy()

    const chevron = container.querySelector('[data-conversation-expand-toggle]')!
    fireEvent.click(chevron)
    expect(onSelect).not.toHaveBeenCalled()

    const child = container.querySelector('[data-conversation-sidebar-child="tab:group-tab-1"]')!
    expect(child).not.toBeNull()
    fireEvent.click(child)

    const state = useAppStore.getState()
    expect(state.activeView).toBe('group-chat')
    expect(state.activeGroupChat).toEqual({ accountId: ME_ID, conversationId: GROUP_ID })
    expect(state.activeAssociatedTabByConversation[`group:${ME_ID}:${GROUP_ID}`]).toBe(
      'group-tab-1'
    )
  })

  it('never leaks unrelated Bot items or other-conversation tabs/delegations into People DM or Group sidebar trees', async () => {
    const invitedBot = {
      kind: 'bot' as const,
      botId: BOT_ID,
      ownerAccountId: ME_ID,
      invitedByAccountId: ME_ID,
      displayName: 'nextknotport',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'nextknotport',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations' as const,
      mentionableBy: 'members' as const,
      speakingMode: 'when_mentioned' as const,
      membershipState: 'active' as const,
      hostOnline: true,
      joinedAt: '2026-12-08T18:00:00Z',
      leftAt: null
    }
    const snapshot: ChatSnapshot = {
      status: 'ready',
      accountId: ME_ID,
      reachable: true,
      realtimeConnected: true,
      conversationsByPeer: {
        [RIYA_ID]: {
          id: DM_CONV_ID,
          peerAccountId: RIYA_ID,
          peerActive: true,
          botMembers: [invitedBot],
          latestSequence: 1,
          deliveredSequence: 1,
          readSequence: 1,
          peerDeliveredSequence: 1,
          peerReadSequence: 1,
          readOutboxSequence: 1,
          unreadCount: 0,
          lastMessage: null,
          updatedAt: '2026-12-08T18:00:00Z'
        }
      },
      groups: [{ ...GROUP, botMembers: [invitedBot] }],
      revision: 1
    }
    const otherDelegation: DelegationView = {
      id: DelegationIdSchema.parse('0193a600-1122-7000-8abc-001122334555'),
      conversationId: OTHER_DM_CONV_ID,
      originMessageId: ServerMessageIdSchema.parse('0193a600-1122-7000-8abc-001122334655'),
      clientOperationId: '0193a600-1122-7000-8abc-001122334755',
      fromAccountId: ALEX_ID,
      fromKind: 'person',
      fromBotId: null,
      toAccountId: ME_ID,
      toKind: 'person',
      toBotId: null,
      passedFromBotId: null,
      purpose: 'handoff',
      subject: 'Unrelated Alex delegation',
      details: '',
      passToOwner: false,
      state: 'requested',
      resumeTo: null,
      questionText: null,
      questionAskerKind: null,
      questionAskerId: null,
      resultText: null,
      resultAttachmentIds: [],
      declineReason: null,
      version: 1,
      createdAt: '2026-12-08T18:00:00Z',
      updatedAt: '2026-12-08T18:00:00Z',
      settledAt: null
    }
    ;(window as unknown as { api: unknown }).api = {
      chat: {
        snapshot: vi.fn(async () => snapshot),
        onChanged: vi.fn(() => () => {}),
        listDelegations: vi.fn(async () => ({ ok: true as const, value: [otherDelegation] }))
      }
    }

    // Attach tabs to OTHER conversations (another contact and another group).
    act(() => {
      const store = useAppStore.getState()
      store.attachConversationTab(
        {
          id: 'alex-tab-1',
          originKind: 'people',
          accountId: ME_ID,
          originId: ALEX_ID,
          conversationId: OTHER_DM_CONV_ID,
          kind: 'agent-chat',
          title: 'Alex unrelated handoff',
          worktreeId: 'folder:fw-nextknotport',
          tabId: 'agent-session:sess-alex',
          sessionId: 'sess-alex',
          agent: 'claude',
          botId: BOT_ID,
          botHostId: 'local',
          botName: 'nextknotport',
          source: 'handoff',
          inheritedContext: true,
          createdAt: 1,
          updatedAt: 1
        },
        { activate: false }
      )
      store.attachConversationTab(
        {
          id: 'other-group-tab-1',
          originKind: 'group',
          accountId: ME_ID,
          originId: OTHER_GROUP_ID,
          conversationId: OTHER_GROUP_ID,
          kind: 'agent-chat',
          title: 'Other group handoff',
          worktreeId: 'folder:fw-nextknotport',
          tabId: 'agent-session:sess-other-group',
          sessionId: 'sess-other-group',
          agent: 'claude',
          botId: BOT_ID,
          botHostId: 'local',
          botName: 'nextknotport',
          source: 'handoff',
          inheritedContext: true,
          createdAt: 2,
          updatedAt: 2
        },
        { activate: false }
      )
    })

    const { container } = render(
      <TooltipProvider>
        <PersonSidebarRow
          contact={CONTACT}
          accountId={ME_ID}
          now={Date.now()}
          isActive
          onOpen={() => {}}
        />
        <UnifiedGroupRow
          group={{ ...GROUP, botMembers: [invitedBot] }}
          accountId={ME_ID}
          localBots={[]}
          isActive
          onSelect={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    // Allow snapshot/delegation microtasks to settle.
    await act(async () => {
      await Promise.resolve()
    })

    expect(container.querySelector('[data-conversation-expand-toggle]')).toBeNull()
    expect(container.querySelector('[data-conversation-status-summary]')).toBeNull()
    expect(container.querySelector('[data-conversation-sidebar-subtree]')).toBeNull()
    expect(screen.queryByText('Alex unrelated handoff')).toBeNull()
    expect(screen.queryByText('Other group handoff')).toBeNull()
    expect(screen.queryByText('Unrelated Alex delegation')).toBeNull()
  })

  it('keeps parent Group and Person names bold while expanded with an active child thread', () => {
    const groupOrigin = {
      kind: 'group' as const,
      accountId: ME_ID,
      originId: GROUP_ID,
      conversationId: GROUP_ID
    }
    const groupOriginKey = conversationOriginKey(groupOrigin)
    const personOrigin = {
      kind: 'people' as const,
      accountId: ME_ID,
      originId: RIYA_ID
    }
    const personOriginKey = conversationOriginKey(personOrigin)

    let groupThreadId = ''
    let personThreadId = ''
    act(() => {
      const store = useAppStore.getState()
      groupThreadId = store.createConversationThread(groupOrigin, {
        title: 'Release sync',
        activate: true
      }).id
      if (!useAppStore.getState().conversationSidebarExpandedByKey[groupOriginKey]) {
        store.toggleConversationSidebarExpanded(groupOriginKey)
      }
      personThreadId = store.createConversationThread(personOrigin, {
        title: 'API follow-up',
        activate: true
      }).id
      if (!useAppStore.getState().conversationSidebarExpandedByKey[personOriginKey]) {
        store.toggleConversationSidebarExpanded(personOriginKey)
      }
    })

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupRow
          group={GROUP}
          accountId={ME_ID}
          localBots={[]}
          isActive
          onSelect={() => {}}
          onManageMembers={() => {}}
        />
        <PersonSidebarRow
          contact={CONTACT}
          accountId={ME_ID}
          now={Date.now()}
          isActive
          onOpen={() => {}}
        />
      </TooltipProvider>
    )

    const groupRow = container.querySelector<HTMLElement>(`[data-unified-group-row="${GROUP_ID}"]`)!
    const groupTitle = screen.getByText(GROUP.title)
    expect(groupRow.getAttribute('data-sidebar-active-row')).toBeNull()
    expect(groupTitle.className).toContain('font-semibold')
    expect(groupTitle.className).toContain('text-sidebar-foreground')
    expect(
      container
        .querySelector(`[data-conversation-thread-row="${groupThreadId}"]`)
        ?.getAttribute('data-sidebar-active-row')
    ).toBe('true')

    const personRow = container.querySelector<HTMLElement>(`[data-person-row="${RIYA_ID}"]`)!
    const personTitle = screen.getByText(CONTACT.name)
    expect(personRow.getAttribute('data-sidebar-active-row')).toBeNull()
    expect(personTitle.className).toContain('font-semibold')
    expect(personTitle.className).toContain('text-sidebar-foreground')
    expect(
      container
        .querySelector(`[data-conversation-thread-row="${personThreadId}"]`)
        ?.getAttribute('data-sidebar-active-row')
    ).toBe('true')
  })

  it('never shows Working spinner for offline or offline-queued Bot runs in Group or DM sidebar, and syncs live when the Bot claims/works and completes', async () => {
    let listener: ((event: ChatChangedEvent) => void) | null = null
    const makeBotMember = (hostOnline: boolean): GroupBotMemberView => ({
      kind: 'bot',
      botId: BOT_ID,
      ownerAccountId: RIYA_ID,
      invitedByAccountId: RIYA_ID,
      displayName: 'Ask me anything',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'ask-me-anything',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations',
      mentionableBy: 'members',
      speakingMode: 'when_mentioned',
      membershipState: 'active',
      hostOnline,
      joinedAt: '2026-12-08T18:00:00Z',
      leftAt: null
    })

    const makeSnapshot = (args: {
      revision: number
      hostOnline: boolean
      groupRuns: ActiveAgentRunView[]
      dmRuns: ActiveAgentRunView[]
    }): ChatSnapshot => {
      const botMember = makeBotMember(args.hostOnline)
      return {
        status: 'ready',
        accountId: ME_ID,
        reachable: true,
        realtimeConnected: true,
        conversationsByPeer: {
          [RIYA_ID]: {
            id: DM_CONV_ID,
            peerAccountId: RIYA_ID,
            peerActive: true,
            botMembers: [botMember],
            latestSequence: 1,
            deliveredSequence: 1,
            readSequence: 1,
            peerDeliveredSequence: 1,
            peerReadSequence: 1,
            readOutboxSequence: 1,
            unreadCount: 0,
            lastMessage: null,
            updatedAt: '2026-12-08T18:00:00Z'
          }
        },
        groups: [{ ...GROUP, botMembers: [botMember] }],
        activeAgentRunsByConversation: {
          [GROUP_ID]: args.groupRuns,
          [DM_CONV_ID]: args.dmRuns
        },
        revision: args.revision
      }
    }

    const offlineGroupRun: ActiveAgentRunView = {
      runId: 'run-group-offline',
      conversationId: GROUP_ID,
      botId: BOT_ID,
      ownerAccountId: RIYA_ID,
      state: 'offline',
      startedAt: null,
      stepLabel: null
    }
    const queuedOfflineDmRun: ActiveAgentRunView = {
      runId: 'run-dm-queued-offline',
      conversationId: DM_CONV_ID,
      botId: BOT_ID,
      ownerAccountId: RIYA_ID,
      state: 'queued',
      startedAt: 1_000,
      stepLabel: null
    }

    let currentSnapshot = makeSnapshot({
      revision: 1,
      hostOnline: false,
      groupRuns: [offlineGroupRun],
      dmRuns: [queuedOfflineDmRun]
    })

    ;(window as unknown as { api: unknown }).api = {
      chat: {
        snapshot: vi.fn(async () => currentSnapshot),
        onChanged: vi.fn((cb: (event: ChatChangedEvent) => void) => {
          listener = cb
          return () => {
            listener = null
          }
        }),
        listDelegations: vi.fn(async () => ({ ok: true as const, value: [] }))
      }
    }

    const { container, rerender } = render(
      <TooltipProvider>
        <UnifiedGroupRow
          group={{ ...GROUP, botMembers: [makeBotMember(false)] }}
          accountId={ME_ID}
          localBots={[]}
          isActive={false}
          onSelect={() => {}}
          onManageMembers={() => {}}
        />
        <PersonSidebarRow
          contact={CONTACT}
          accountId={ME_ID}
          now={Date.now()}
          isActive={false}
          onOpen={() => {}}
        />
      </TooltipProvider>
    )

    await act(async () => {
      await Promise.resolve()
    })

    // Both explicit `offline` (Group) and `queued` with `hostOnline: false` (DM) show ZERO working badges/spinners.
    expect(container.querySelector('[data-conversation-status-working]')).toBeNull()
    expect(container.querySelector('[data-live-generating="true"]')).toBeNull()
    expect(container.querySelector('[data-conversation-status-summary]')).toBeNull()
    expect(container.querySelector('[data-conversation-expand-toggle]')).toBeNull()

    // Bot comes online while run is still queued: shows Waiting (1), still NO Working spinner.
    currentSnapshot = makeSnapshot({
      revision: 2,
      hostOnline: true,
      groupRuns: [{ ...offlineGroupRun, state: 'queued', startedAt: 2_000 }],
      dmRuns: [{ ...queuedOfflineDmRun, state: 'queued', startedAt: 2_000 }]
    })
    act(() => {
      listener?.({ snapshot: currentSnapshot, touchedConversationIds: [GROUP_ID, DM_CONV_ID] })
    })
    rerender(
      <TooltipProvider>
        <UnifiedGroupRow
          group={{ ...GROUP, botMembers: [makeBotMember(true)] }}
          accountId={ME_ID}
          localBots={[]}
          isActive={false}
          onSelect={() => {}}
          onManageMembers={() => {}}
        />
        <PersonSidebarRow
          contact={CONTACT}
          accountId={ME_ID}
          now={Date.now()}
          isActive={false}
          onOpen={() => {}}
        />
      </TooltipProvider>
    )

    expect(container.querySelector('[data-conversation-status-working]')).toBeNull()
    expect(container.querySelector('[data-live-generating="true"]')).toBeNull()
    expect(container.querySelectorAll('[data-conversation-status-waiting="1"]')).toHaveLength(2)

    // Bot claims/starts working: live Working badge (1) + spinner appear immediately on both Group & DM rows.
    currentSnapshot = makeSnapshot({
      revision: 3,
      hostOnline: true,
      groupRuns: [{ ...offlineGroupRun, state: 'working', startedAt: 3_000, stepLabel: 'Reading' }],
      dmRuns: [{ ...queuedOfflineDmRun, state: 'claimed', startedAt: 3_000, stepLabel: null }]
    })
    act(() => {
      listener?.({ snapshot: currentSnapshot, touchedConversationIds: [GROUP_ID, DM_CONV_ID] })
    })

    expect(container.querySelectorAll('[data-conversation-status-working="1"]')).toHaveLength(2)
    expect(container.querySelectorAll('[data-live-generating="true"]')).toHaveLength(2)

    // Run ends: working counts return to 0 and spinners disappear immediately.
    currentSnapshot = makeSnapshot({
      revision: 4,
      hostOnline: true,
      groupRuns: [],
      dmRuns: []
    })
    act(() => {
      listener?.({ snapshot: currentSnapshot, touchedConversationIds: [GROUP_ID, DM_CONV_ID] })
    })

    expect(container.querySelector('[data-conversation-status-working]')).toBeNull()
    expect(container.querySelector('[data-live-generating="true"]')).toBeNull()
    expect(container.querySelector('[data-conversation-status-summary]')).toBeNull()
  })

  it('maps unaccepted (requested) Bot delegations to waiting rather than working in the sidebar tree', async () => {
    const requestedBotDelegation: DelegationView = {
      id: DelegationIdSchema.parse('0193a600-1122-7000-8abc-001122334588'),
      conversationId: GROUP_ID,
      originMessageId: ServerMessageIdSchema.parse('0193a600-1122-7000-8abc-001122334688'),
      clientOperationId: '0193a600-1122-7000-8abc-001122334788',
      fromAccountId: ME_ID,
      fromKind: 'person',
      fromBotId: null,
      toAccountId: RIYA_ID,
      toKind: 'bot',
      toBotId: BOT_ID,
      passedFromBotId: null,
      purpose: 'handoff',
      subject: 'Wait for offline bot',
      details: '',
      passToOwner: false,
      state: 'requested',
      resumeTo: null,
      questionText: null,
      questionAskerKind: null,
      questionAskerId: null,
      resultText: null,
      resultAttachmentIds: [],
      declineReason: null,
      version: 1,
      createdAt: '2026-12-08T18:00:00Z',
      updatedAt: '2026-12-08T18:00:00Z',
      settledAt: null
    }
    const snapshot: ChatSnapshot = {
      status: 'ready',
      accountId: ME_ID,
      reachable: true,
      realtimeConnected: true,
      conversationsByPeer: {},
      groups: [GROUP],
      revision: 1
    }
    ;(window as unknown as { api: unknown }).api = {
      chat: {
        snapshot: vi.fn(async () => snapshot),
        onChanged: vi.fn(() => () => {}),
        listDelegations: vi.fn(async () => ({ ok: true as const, value: [requestedBotDelegation] }))
      }
    }

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupRow
          group={GROUP}
          accountId={ME_ID}
          localBots={[]}
          isActive
          onSelect={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    await act(async () => {
      await Promise.resolve()
    })

    expect(container.querySelector('[data-conversation-status-working]')).toBeNull()
    expect(container.querySelector('[data-live-generating="true"]')).toBeNull()
    expect(
      container
        .querySelector('[data-conversation-status-waiting]')
        ?.getAttribute('data-conversation-status-waiting')
    ).toBe('1')
  })
})
