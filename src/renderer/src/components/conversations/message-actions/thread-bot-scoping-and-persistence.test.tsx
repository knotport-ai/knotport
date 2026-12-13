// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UnifiedGroupChatView } from '@/components/bots/UnifiedGroupChat'
import { UnifiedGroupRow } from '@/components/bots/UnifiedGroupRow'
import { buildConversationThreadTabItems } from '@/components/conversations/associated-chat-tab-items'
import type { ConversationDelegationsState } from '@/components/conversations/use-conversation-delegations'
import { COMPOSER_MENTION_HIGHLIGHT_CLASS } from '@/components/people/composer/MentionHighlightTextarea'
import { ContactChatTranscriptBody } from '@/components/people/ContactChatTranscriptScroll'
import { useAppStore } from '@/store'
import {
  clearPersistedConversationAssociatedTabs,
  conversationOriginKey
} from '@/store/slices/ui/conversation-associated-tabs'
import { clearPersistedConversationThreads } from '@/store/slices/ui/conversation-threads'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { resetConversationMessageStateForTest } from './conversation-message-state-store'
import {
  buildThreadMessageMetadata,
  extractMessageThreadId,
  filterAgentRunsForThread
} from './message-quote-model'

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  readBots: () => []
}))

vi.mock('@/lib/bot-group-list', () => ({
  useBotGroups: () => []
}))

vi.mock('@/components/bots/use-unified-groups', () => ({
  useUnifiedGroups: () => ({ accountId: null, groups: [] })
}))

vi.mock('@/components/people/use-people', () => ({
  usePeople: () => ({
    snapshot: {
      kind: 'ready',
      accountId: AccountIdSchema.parse('acct_11111111111111111111111111111111'),
      contacts: [],
      incoming: [],
      outgoing: [],
      blocked: [],
      selfProfile: null
    }
  })
}))

const ME = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const RIYA = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_ID = BotIdSchema.parse('bot_scout')

function makeGroup(): GroupConversationView {
  return {
    id: GROUP_ID,
    kind: 'group',
    title: 'test group',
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
        accountId: ME,
        displayName: 'Shu',
        avatarUrl: null,
        role: 'owner',
        membershipState: 'active',
        lastDeliveredSequence: 1,
        lastReadSequence: 1,
        joinedAt: '2026-12-08T00:00:00Z',
        leftAt: null
      },
      {
        kind: 'person',
        accountId: RIYA,
        displayName: 'Riya Patel',
        avatarUrl: null,
        role: 'member',
        membershipState: 'active',
        lastDeliveredSequence: 1,
        lastReadSequence: 1,
        joinedAt: '2026-12-08T00:00:00Z',
        leftAt: null
      }
    ],
    botMembers: [
      {
        kind: 'bot',
        botId: BOT_ID,
        ownerAccountId: ME,
        invitedByAccountId: ME,
        displayName: 'Ask me anything',
        avatarDescriptor: {
          source: 'generated',
          style: 'gaze-3d',
          seed: 's1',
          rendererVersion: null,
          uploadedAsset: null,
          version: 1
        },
        agentKind: 'claude',
        accessScope: 'participant_conversations',
        mentionableBy: 'members',
        speakingMode: 'conversation',
        membershipState: 'active',
        hostOnline: true,
        joinedAt: '2026-12-08T00:00:00Z',
        leftAt: null
      }
    ],
    latestSequence: 2,
    deliveredSequence: 2,
    readSequence: 2,
    unreadCount: 0,
    needsYouCount: 0,
    lastMessage: null,
    sidebarOrder: 0,
    updatedAt: '2026-12-08T00:00:00Z'
  }
}

function makeMessage(
  overrides: Omit<Partial<MessageView>, 'clientId'> & { clientId: string; body: string }
): MessageView {
  return {
    serverId: null,
    serverSeq: null,
    conversationId: GROUP_ID,
    senderId: RIYA,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    createdAt: '2026-12-08T00:00:00Z',
    state: 'delivered',
    failureReason: null,
    ...overrides,
    clientId: ClientMessageIdSchema.parse(overrides.clientId)
  }
}

beforeEach(() => {
  resetConversationMessageStateForTest()
  clearPersistedConversationThreads()
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

afterEach(() => {
  cleanup()
  resetConversationMessageStateForTest()
  clearPersistedConversationThreads()
  clearPersistedConversationAssociatedTabs()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('Thread-scoped Bot runs, durable thread persistence, and synced message hydration', () => {
  it('scopes Group Bot Working runs strictly to their triggering thread so thread @Bot runs never leak into the main room', () => {
    const group = makeGroup()
    const origin = {
      kind: 'group' as const,
      accountId: ME,
      originId: GROUP_ID,
      conversationId: GROUP_ID
    }
    const mainTriggerServerId = ServerMessageIdSchema.parse('0193a600-0000-7000-8000-000000000101')
    const threadTriggerServerId = ServerMessageIdSchema.parse(
      '0193a600-0000-7000-8000-000000000102'
    )

    let threadId = ''
    act(() => {
      const thread = useAppStore.getState().createConversationThread(origin, {
        title: 'New thread',
        activate: true
      })
      threadId = thread.id
    })

    const mainTriggerMsg = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000103',
      serverId: mainTriggerServerId,
      senderId: ME,
      body: '@Ask me anything main question'
    })
    const threadTriggerMsg = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000104',
      serverId: threadTriggerServerId,
      senderId: ME,
      body: '@Ask me anything thread question',
      metadata: buildThreadMessageMetadata({ id: threadId, title: 'New thread' })
    })

    const activeRuns = [
      {
        runId: 'run-thread-1',
        conversationId: GROUP_ID,
        botId: BOT_ID,
        ownerAccountId: ME,
        state: 'working' as const,
        startedAt: Date.now(),
        stepLabel: 'Checking thread details',
        triggerMessageId: threadTriggerServerId
      }
    ]

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupChatView
          group={group}
          accountId={ME}
          messages={[mainTriggerMsg, threadTriggerMsg]}
          localBots={[]}
          activeRuns={activeRuns}
          onSend={() => {}}
          onRetry={() => {}}
          onDiscard={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    expect(
      container.querySelector(`[data-anchored-agent-runs="${threadTriggerServerId}"]`)
    ).not.toBeNull()
    expect(container.querySelector(`[data-agent-run-progress="${BOT_ID}"]`)).not.toBeNull()
    expect(container.textContent).toContain('Checking thread details')

    act(() => {
      useAppStore.getState().selectConversationThread(origin, null)
    })
    expect(container.querySelector('[data-anchored-agent-runs]')).toBeNull()
    expect(container.querySelector('[data-agent-run-exiting="true"]')).toBeNull()
    expect(container.querySelector(`[data-agent-run-progress="${BOT_ID}"]`)).toBeNull()
  })

  it('scopes 1:1 DM Discussion thread Bot Working rows & Bot replies to that thread and strips raw Markdown from pre-existing thread titles', () => {
    const dmOrigin = {
      kind: 'people' as const,
      accountId: ME,
      originId: RIYA,
      conversationId: GROUP_ID
    }
    const triggerServerId = ServerMessageIdSchema.parse('0193a600-0000-7000-8000-000000000301')
    const anchorMsg = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000300',
      senderId: RIYA,
      body: 'Cannot send **kordi.ai** details'
    })

    const dmThread = useAppStore.getState().createConversationThread(dmOrigin, {
      title: 'Cannot send **kordi.ai** details',
      anchorMessageId: anchorMsg.clientId,
      anchorAuthorName: 'Riya Patel',
      anchorSnippet: anchorMsg.body,
      activate: true
    })

    const tabItems = buildConversationThreadTabItems([dmThread])
    expect(tabItems[0]?.name).toBe('Cannot send kordi.ai details')
    expect(tabItems[0]?.name).not.toContain('**')

    const dmThreadTrigger = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000302',
      serverId: triggerServerId,
      senderId: ME,
      body: '@Ask me anything hi',
      metadata: buildThreadMessageMetadata({
        id: dmThread.id,
        title: dmThread.title,
        anchorMessageId: anchorMsg.clientId
      })
    })
    const dmThreadBotReply = makeMessage({
      clientId: '0193a600-0000-7000-8000-000000000303',
      senderId: ME,
      senderKind: 'bot',
      senderBotId: BOT_ID,
      kind: 'bot_reply',
      body: 'Hi inside the 1:1 DM discussion thread!',
      metadata: buildThreadMessageMetadata({
        id: dmThread.id,
        title: dmThread.title,
        anchorMessageId: anchorMsg.clientId
      })
    })
    const allDmMessages = [anchorMsg, dmThreadTrigger, dmThreadBotReply]
    const allRuns = [
      {
        runId: 'dm-thread-run-1',
        conversationId: GROUP_ID,
        botId: BOT_ID,
        ownerAccountId: ME,
        state: 'working' as const,
        startedAt: Date.now(),
        stepLabel: 'Thinking in DM thread',
        triggerMessageId: triggerServerId
      }
    ]

    const threadRuns = filterAgentRunsForThread(allRuns, dmThread.id, allDmMessages)
    const mainRuns = filterAgentRunsForThread(allRuns, null, allDmMessages)
    expect(threadRuns).toHaveLength(1)
    expect(mainRuns).toHaveLength(0)

    const dmProps = {
      origin: dmOrigin,
      pinnedMessages: [] as const,
      reachable: true,
      error: null,
      loadingInitial: false,
      scrollRef: { current: null },
      stickToBottomRef: { current: true },
      hasMore: false,
      loadingEarlier: false,
      conversation: null,
      ownBots: [] as const,
      accountId: ME,
      person: {
        id: RIYA,
        name: 'Riya Patel',
        handle: '@riya',
        face: { kind: 'generated' as const, seed: 'riya' },
        presence: { kind: 'online' as const },
        agentsAllowed: true
      },
      delegations: {
        delegations: [],
        byOriginMessageId: new Map(),
        byId: new Map(),
        busyId: null,
        actions: {
          onAccept: async () => {},
          onAskBack: async () => {},
          onAnswer: async () => {},
          onComplete: async () => {},
          onDecline: async () => {},
          onWithdraw: async () => {}
        },
        createDelegation: async () => null,
        refresh: async () => {}
      } satisfies ConversationDelegationsState,
      mentionHints: [] as const,
      highlightedMessageId: null,
      selectionMode: false,
      selectedIds: new Set<string>(),
      onToggleSelect: () => {},
      onJumpToMessage: () => {},
      onUnpin: () => {},
      onLoadEarlier: () => {},
      onRetry: () => {},
      onDiscard: () => {},
      onReply: () => {}
    }

    const threadMessages = allDmMessages.filter(
      (m) => extractMessageThreadId(m.metadata) === dmThread.id
    )
    const { container, rerender } = render(
      <TooltipProvider>
        <ContactChatTranscriptBody
          {...dmProps}
          activeThread={dmThread}
          messages={threadMessages}
          activeRuns={threadRuns}
        />
      </TooltipProvider>
    )

    expect(container.querySelector('[data-thread-anchor-banner]')).toBeNull()
    expect(container.querySelector(`[data-thread-anchor-quote="${dmThread.id}"]`)).not.toBeNull()
    expect(container.querySelector(`[data-agent-run-progress="${BOT_ID}"]`)).not.toBeNull()
    expect(screen.getByText('Hi inside the 1:1 DM discussion thread!')).toBeTruthy()

    const mainMessages = allDmMessages.filter((m) => extractMessageThreadId(m.metadata) === null)
    rerender(
      <TooltipProvider>
        <ContactChatTranscriptBody
          {...dmProps}
          activeThread={null}
          messages={mainMessages}
          activeRuns={mainRuns}
        />
      </TooltipProvider>
    )

    expect(container.querySelector(`[data-agent-run-progress="${BOT_ID}"]`)).toBeNull()
    expect(screen.queryByText('Hi inside the 1:1 DM discussion thread!')).toBeNull()
    expect(screen.getByText('Cannot send **kordi.ai** details')).toBeTruthy()
    expect(COMPOSER_MENTION_HIGHLIGHT_CLASS).toContain('px-0')
    expect(COMPOSER_MENTION_HIGHLIGHT_CLASS).toContain('mx-0')
    expect(COMPOSER_MENTION_HIGHLIGHT_CLASS).toContain('font-normal')
    expect(COMPOSER_MENTION_HIGHLIGHT_CLASS).not.toMatch(
      /\bpx-(?:0\.5|1|1\.5|\[1px\])\b|\b-mx-\[1px\]\b|\bfont-medium\b/
    )
  })

  it('persists threads across restart/rehydration and auto-hydrates threads from synced message metadata into clean localStorage', async () => {
    const group = makeGroup()
    const origin = {
      kind: 'group' as const,
      accountId: ME,
      originId: GROUP_ID,
      conversationId: GROUP_ID
    }
    const originKey = conversationOriginKey(origin)

    const persistedUiPatches: Record<string, unknown>[] = []
    const prevWindowApi = (window as unknown as { api?: unknown }).api
    ;(window as unknown as { api?: unknown }).api = {
      ui: {
        set: vi.fn(async (patch: Record<string, unknown>) => {
          persistedUiPatches.push(patch)
        })
      }
    }

    try {
      let createdThreadId = ''
      act(() => {
        const thread = useAppStore.getState().createConversationThread(origin, {
          title: 'Launch thread',
          activate: true
        })
        createdThreadId = thread.id
      })

      expect(persistedUiPatches.length).toBeGreaterThan(0)
      const savedThreadsPatch = persistedUiPatches.at(-1)!
      expect(
        (savedThreadsPatch.conversationThreadsByKey as Record<string, { id: string }[]>)?.[
          originKey
        ]?.[0]?.id
      ).toBe(createdThreadId)

      // Simulate full app relaunch onto a fresh origin with empty localStorage:
      // hydratePersistedUI restores conversationThreadsByKey + sidebar expansion from disk UI state.
      clearPersistedConversationThreads()
      act(() => {
        useAppStore.setState({
          conversationThreadsByKey: {},
          deletedConversationThreadIdsByKey: {},
          conversationSidebarExpandedByKey: {}
        })
        useAppStore.getState().hydratePersistedUI(
          {
            conversationThreadsByKey: savedThreadsPatch.conversationThreadsByKey as never,
            conversationSidebarExpandedByKey:
              savedThreadsPatch.conversationSidebarExpandedByKey as never
          } as never,
          'startup'
        )
      })

      expect(useAppStore.getState().conversationThreadsByKey[originKey]?.[0]?.title).toBe(
        'Launch thread'
      )

      const { container, unmount } = render(
        <TooltipProvider>
          <UnifiedGroupRow
            group={group}
            accountId={ME}
            localBots={[]}
            isActive
            onSelect={() => {}}
            onManageMembers={() => {}}
          />
        </TooltipProvider>
      )
      expect(container.querySelector('[data-conversation-expand-toggle]')).not.toBeNull()
      expect(
        container.querySelector(`[data-conversation-thread-row="${createdThreadId}"]`)
      ).not.toBeNull()
      unmount()

      // Clean device (empty localStorage + empty PersistedUI): synced message metadata auto-hydrates thread.
      clearPersistedConversationThreads()
      act(() => {
        useAppStore.setState({
          conversationThreadsByKey: {},
          deletedConversationThreadIdsByKey: {},
          conversationSidebarExpandedByKey: {}
        })
      })

      const syncedThreadMsg = makeMessage({
        clientId: '0193a600-0000-7000-8000-000000000201',
        senderId: RIYA,
        body: 'Follow-up in synced thread',
        metadata: {
          thread: {
            version: 1,
            id: 'thread_synced_99',
            title: 'Synced design review'
          }
        }
      })

      render(
        <TooltipProvider>
          <UnifiedGroupChatView
            group={group}
            accountId={ME}
            messages={[syncedThreadMsg]}
            localBots={[]}
            onSend={() => {}}
            onRetry={() => {}}
            onDiscard={() => {}}
            onManageMembers={() => {}}
          />
        </TooltipProvider>
      )

      await waitFor(() => {
        const hydrated = useAppStore.getState().conversationThreadsByKey[originKey] ?? []
        expect(hydrated.some((t) => t.id === 'thread_synced_99')).toBe(true)
        expect(hydrated.find((t) => t.id === 'thread_synced_99')?.title).toBe(
          'Synced design review'
        )
      })

      // Local rename survives re-hydration; deletion tombstones against resurrection.
      act(() => {
        useAppStore
          .getState()
          .renameConversationThread(originKey, 'thread_synced_99', 'Custom local title')
        useAppStore.getState().hydrateConversationThreadsFromMessages(origin, [syncedThreadMsg])
      })
      expect(
        useAppStore
          .getState()
          .conversationThreadsByKey[originKey]?.find((t) => t.id === 'thread_synced_99')?.title
      ).toBe('Custom local title')

      act(() => {
        useAppStore.getState().deleteConversationThread(originKey, 'thread_synced_99')
        useAppStore.getState().hydrateConversationThreadsFromMessages(origin, [syncedThreadMsg])
      })
      expect(
        useAppStore
          .getState()
          .conversationThreadsByKey[originKey]?.find((t) => t.id === 'thread_synced_99')
      ).toBeUndefined()
    } finally {
      ;(window as unknown as { api?: unknown }).api = prevWindowApi
    }
  })
})
