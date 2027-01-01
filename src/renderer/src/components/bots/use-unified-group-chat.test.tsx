// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { ChatApi } from '../../../../preload/api/chat/chat-api'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type ChatChangedEvent,
  type ChatResult,
  type ChatSnapshot,
  type GroupConversationView,
  type GroupHistoryPage,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { resetChatClientStoreForTest } from '../people/chat-client-store'
import UnifiedGroupChatPage from './UnifiedGroupChatPage'
import { UnifiedGroupRow } from './UnifiedGroupRow'

const ME_ID = AccountIdSchema.parse('acct_e4874ae8546e43cb89a730d57f5b614d')
const PEER_ID = AccountIdSchema.parse('acct_5d884990581e4edf822a8bc5c99e2dfa')
const GROUP_ID = ConversationIdSchema.parse('cd0fb549-750c-4fb0-82f4-04b5fba19f42')
const OTHER_DM_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')

const SAMPLE_GROUP: GroupConversationView = {
  id: GROUP_ID,
  kind: 'group',
  title: 'Launch Crew',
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
      lastDeliveredSequence: 2,
      lastReadSequence: 2,
      joinedAt: '2026-12-09T04:05:10Z',
      leftAt: null
    },
    {
      kind: 'person',
      accountId: PEER_ID,
      displayName: 'Riya Patel',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 2,
      lastReadSequence: 2,
      joinedAt: '2026-12-09T04:05:10Z',
      leftAt: null
    }
  ],
  botMembers: [],
  latestSequence: 2,
  deliveredSequence: 2,
  readSequence: 2,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: null,
  updatedAt: '2026-12-09T04:06:00Z'
}

const SAMPLE_MESSAGES: MessageView[] = [
  {
    clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde001'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde002'),
    conversationId: GROUP_ID,
    serverSeq: 1,
    senderId: PEER_ID,
    senderKind: 'person',
    kind: 'text',
    body: 'First cached group message',
    createdAt: '2026-12-09T04:05:30Z',
    state: 'read',
    failureReason: null
  },
  {
    clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde003'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde004'),
    conversationId: GROUP_ID,
    serverSeq: 2,
    senderId: ME_ID,
    senderKind: 'person',
    kind: 'text',
    body: 'Second cached group message',
    createdAt: '2026-12-09T04:06:00Z',
    state: 'sent',
    failureReason: null
  }
]

const SAMPLE_PAGE: GroupHistoryPage = {
  conversation: SAMPLE_GROUP,
  messages: SAMPLE_MESSAGES,
  nextBeforeSequence: null,
  hasMore: false
}

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => []
}))

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function makeReadySnapshot(
  revision = 1,
  groups: readonly GroupConversationView[] = [SAMPLE_GROUP]
): ChatSnapshot {
  return {
    status: 'ready',
    accountId: ME_ID,
    reachable: true,
    realtimeConnected: true,
    conversationsByPeer: {},
    groups: [...groups],
    activeAgentRunsByConversation: {},
    revision
  }
}

function installFakeChatApi(overrides: {
  groupHistory: ChatApi['groupHistory']
  listDelegations: ChatApi['listDelegations']
}) {
  const listeners = new Set<(event: ChatChangedEvent) => void>()
  const snapshot = makeReadySnapshot(1)
  const api = {
    snapshot: vi.fn(async () => snapshot),
    onChanged: vi.fn((cb: (event: ChatChangedEvent) => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    }),
    groupHistory: overrides.groupHistory,
    listDelegations: overrides.listDelegations,
    markRead: vi.fn(async () => ({ ok: true as const, value: undefined })),
    send: vi.fn(),
    retry: vi.fn(),
    discard: vi.fn()
  } as unknown as ChatApi
  ;(window as unknown as { api?: { chat?: ChatApi } }).api = { chat: api }
  return {
    api,
    emitChanged: (event: ChatChangedEvent) => {
      listeners.forEach((cb) => cb(event))
    }
  }
}

beforeEach(() => {
  resetChatClientStoreForTest()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

afterEach(() => {
  cleanup()
  resetChatClientStoreForTest()
  delete (window as unknown as { api?: unknown }).api
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('UnifiedGroupChatPage instant hydration & parallel loading', () => {
  it('loads group history and delegations in parallel on mount without waiting sequentially', async () => {
    const historyDeferred = createDeferred<ChatResult<GroupHistoryPage>>()
    const delegationsDeferred = createDeferred<ChatResult<DelegationView[]>>()
    const groupHistory = vi.fn(() => historyDeferred.promise)
    const listDelegations = vi.fn(() => delegationsDeferred.promise)
    const { emitChanged } = installFakeChatApi({ groupHistory, listDelegations })

    act(() => {
      useAppStore.setState({
        activeView: 'group-chat',
        activeGroupChat: { accountId: ME_ID, conversationId: GROUP_ID },
        groupChatTabs: { accountId: ME_ID, conversationIds: [GROUP_ID] }
      })
    })

    render(
      <TooltipProvider>
        <UnifiedGroupChatPage />
      </TooltipProvider>
    )

    act(() => {
      emitChanged({ snapshot: makeReadySnapshot(1), touchedConversationIds: [] })
    })

    // Both IPC calls must be in flight simultaneously while neither has resolved yet.
    expect(groupHistory).toHaveBeenCalledTimes(1)
    expect(listDelegations).toHaveBeenCalledTimes(1)

    await act(async () => {
      historyDeferred.resolve({ ok: true, value: SAMPLE_PAGE })
      delegationsDeferred.resolve({ ok: true, value: [] })
      await Promise.all([historyDeferred.promise, delegationsDeferred.promise])
    })

    expect(screen.getByText('First cached group message')).toBeTruthy()
    expect(screen.getByText('Second cached group message')).toBeTruthy()
  })

  it('renders cached messages synchronously on repeat open with zero blank flash while refresh is pending', async () => {
    let callCount = 0
    const secondHistory = createDeferred<ChatResult<GroupHistoryPage>>()
    const groupHistory = vi.fn((): Promise<ChatResult<GroupHistoryPage>> => {
      callCount += 1
      return callCount === 1
        ? Promise.resolve({ ok: true, value: SAMPLE_PAGE })
        : secondHistory.promise
    })
    const listDelegations = vi.fn(async (): Promise<ChatResult<DelegationView[]>> => ({
      ok: true,
      value: []
    }))
    const { emitChanged } = installFakeChatApi({ groupHistory, listDelegations })

    act(() => {
      useAppStore.setState({
        activeView: 'group-chat',
        activeGroupChat: { accountId: ME_ID, conversationId: GROUP_ID },
        groupChatTabs: { accountId: ME_ID, conversationIds: [GROUP_ID] }
      })
    })

    const first = render(
      <TooltipProvider>
        <UnifiedGroupChatPage />
      </TooltipProvider>
    )

    await act(async () => {
      emitChanged({ snapshot: makeReadySnapshot(1), touchedConversationIds: [] })
      await Promise.resolve()
    })
    expect(screen.getByText('First cached group message')).toBeTruthy()

    // Switch away (unmount), then re-open while the background refresh stays pending.
    first.unmount()

    render(
      <TooltipProvider>
        <UnifiedGroupChatPage />
      </TooltipProvider>
    )

    // Synchronous first frame immediately renders cached messages without waiting on IPC.
    expect(screen.getByText('First cached group message')).toBeTruthy()
    expect(screen.getByText('Second cached group message')).toBeTruthy()
  })

  it('deduplicates in-flight hover prefetch with mount and ignores unrelated conversation revisions', async () => {
    const hoverHistory = createDeferred<ChatResult<GroupHistoryPage>>()
    const hoverDelegations = createDeferred<ChatResult<DelegationView[]>>()
    const groupHistory = vi.fn(() => hoverHistory.promise)
    const listDelegations = vi.fn(() => hoverDelegations.promise)
    const { emitChanged } = installFakeChatApi({ groupHistory, listDelegations })

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupRow
          group={SAMPLE_GROUP}
          accountId={ME_ID}
          localBots={[]}
          isActive={false}
          onSelect={() => {
            useAppStore.getState().openGroupChat({ accountId: ME_ID, conversationId: GROUP_ID })
          }}
          onManageMembers={() => {}}
        />
        <UnifiedGroupChatPage />
      </TooltipProvider>
    )

    act(() => {
      emitChanged({ snapshot: makeReadySnapshot(1), touchedConversationIds: [] })
    })

    const row = container.querySelector<HTMLElement>(`[data-unified-group-row="${GROUP_ID}"]`)!
    fireEvent.pointerEnter(row)
    expect(groupHistory).toHaveBeenCalledTimes(1)
    expect(listDelegations).toHaveBeenCalledTimes(1)

    // Clicking while hover prefetch is still in flight reuses the in-flight promises.
    fireEvent.click(row)
    expect(groupHistory).toHaveBeenCalledTimes(1)
    expect(listDelegations).toHaveBeenCalledTimes(1)

    await act(async () => {
      hoverHistory.resolve({ ok: true, value: SAMPLE_PAGE })
      hoverDelegations.resolve({ ok: true, value: [] })
      await Promise.all([hoverHistory.promise, hoverDelegations.promise])
    })

    expect(screen.getByText('First cached group message')).toBeTruthy()

    // An update to a different conversation must not trigger spurious re-fetches for this group.
    act(() => {
      emitChanged({
        snapshot: makeReadySnapshot(2),
        touchedConversationIds: [OTHER_DM_ID]
      })
    })
    expect(groupHistory).toHaveBeenCalledTimes(1)
    expect(listDelegations).toHaveBeenCalledTimes(1)
  })

  it('renders named left/closed system events and a calm read-only banner for closed groups', async () => {
    const closedGroup: GroupConversationView = {
      ...SAMPLE_GROUP,
      closedAt: '2026-12-09T04:15:00Z',
      closedByAccountId: ME_ID,
      members: SAMPLE_GROUP.members.map((m) =>
        m.accountId === PEER_ID
          ? { ...m, membershipState: 'left', leftAt: '2026-12-09T04:10:00Z' }
          : m
      )
    }
    const eventMessages: MessageView[] = [
      ...SAMPLE_MESSAGES,
      {
        clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde010'),
        serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde011'),
        conversationId: GROUP_ID,
        serverSeq: 3,
        senderId: PEER_ID,
        senderKind: 'system',
        kind: 'event',
        body: 'Left the group',
        metadata: {
          event: 'left',
          reason: 'left',
          account_id: PEER_ID,
          actor_account_id: PEER_ID
        },
        createdAt: '2026-12-09T04:10:00Z',
        state: 'read',
        failureReason: null
      },
      {
        clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde012'),
        serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde013'),
        conversationId: GROUP_ID,
        serverSeq: 4,
        senderId: ME_ID,
        senderKind: 'system',
        kind: 'event',
        body: 'Group closed',
        metadata: {
          event: 'closed',
          closed_by_account_id: ME_ID
        },
        createdAt: '2026-12-09T04:15:00Z',
        state: 'read',
        failureReason: null
      }
    ]
    const closedPage: GroupHistoryPage = {
      conversation: closedGroup,
      messages: eventMessages,
      nextBeforeSequence: null,
      hasMore: false
    }
    const { emitChanged } = installFakeChatApi({
      groupHistory: vi.fn(async () => ({ ok: true as const, value: closedPage })),
      listDelegations: vi.fn(async () => ({ ok: true as const, value: [] }))
    })

    act(() => {
      useAppStore.setState({
        activeView: 'group-chat',
        activeGroupChat: { accountId: ME_ID, conversationId: GROUP_ID },
        groupChatTabs: { accountId: ME_ID, conversationIds: [GROUP_ID] }
      })
    })

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupChatPage />
      </TooltipProvider>
    )

    await act(async () => {
      emitChanged({
        snapshot: makeReadySnapshot(1, [closedGroup]),
        touchedConversationIds: [GROUP_ID]
      })
      await Promise.resolve()
    })

    expect(screen.getByText('Riya Patel left the group')).toBeTruthy()
    expect(screen.getByText('Sam York closed the group')).toBeTruthy()
    const banner = container.querySelector('[data-unified-group-closed-banner]')
    expect(banner?.textContent).toContain(
      'This group was closed by Sam York. You can still read past messages.'
    )
    expect(container.querySelector('textarea')).toBeNull()
  })

  it('renders owner_transferred system event centered in transcript and switches away cleanly when the leaver exits', async () => {
    const transferredGroup: GroupConversationView = {
      ...SAMPLE_GROUP,
      members: SAMPLE_GROUP.members.map((m) =>
        m.accountId === ME_ID
          ? { ...m, membershipState: 'left', leftAt: '2026-12-09T04:10:00Z' }
          : { ...m, role: 'owner' }
      )
    }
    const transferredMessages: MessageView[] = [
      ...SAMPLE_MESSAGES,
      {
        clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde020'),
        serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde021'),
        conversationId: GROUP_ID,
        serverSeq: 3,
        senderId: ME_ID,
        senderKind: 'system',
        kind: 'event',
        body: 'Sam York left the group',
        metadata: {
          event: 'left',
          reason: 'left',
          account_id: ME_ID,
          actor_account_id: ME_ID,
          target_display_name: 'Sam York'
        },
        createdAt: '2026-12-09T04:10:00Z',
        state: 'read',
        failureReason: null
      },
      {
        clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde022'),
        serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde023'),
        conversationId: GROUP_ID,
        serverSeq: 4,
        senderId: ME_ID,
        senderKind: 'system',
        kind: 'event',
        body: 'Group ownership was transferred',
        metadata: {
          event: 'owner_transferred',
          actor_account_id: ME_ID,
          actor_display_name: 'Sam York',
          new_owner_account_id: PEER_ID,
          new_owner_display_name: 'Riya Patel'
        },
        createdAt: '2026-12-09T04:10:01Z',
        state: 'read',
        failureReason: null
      }
    ]
    let removed = false
    const groupHistory = vi.fn(async (): Promise<ChatResult<GroupHistoryPage>> =>
      removed
        ? { ok: false, error: { kind: 'not-found' } }
        : {
            ok: true,
            value: {
              conversation: transferredGroup,
              messages: transferredMessages,
              nextBeforeSequence: null,
              hasMore: false
            }
          }
    )
    const { emitChanged } = installFakeChatApi({
      groupHistory,
      listDelegations: vi.fn(async () => ({ ok: true as const, value: [] }))
    })

    act(() => {
      useAppStore.setState({
        activeView: 'group-chat',
        activeGroupChat: { accountId: ME_ID, conversationId: GROUP_ID },
        groupChatTabs: { accountId: ME_ID, conversationIds: [GROUP_ID] }
      })
    })

    const { container } = render(
      <TooltipProvider>
        <UnifiedGroupChatPage />
      </TooltipProvider>
    )

    await act(async () => {
      emitChanged({
        snapshot: makeReadySnapshot(1, [transferredGroup]),
        touchedConversationIds: [GROUP_ID]
      })
      await Promise.resolve()
    })

    expect(screen.getByText('Sam York left the group')).toBeTruthy()
    expect(screen.getByText('Riya Patel is now the group owner')).toBeTruthy()
    const eventLine = container.querySelector(
      '[data-group-event-line="0193a601-2200-7000-9001-aabbccdde022"]'
    )
    expect(eventLine?.className).toContain('text-center')

    // Once the leaver's local group is deleted and removed from snapshot.groups, the open room
    // immediately evicts cached messages and switches away cleanly.
    removed = true
    await act(async () => {
      emitChanged({
        snapshot: makeReadySnapshot(2, []),
        touchedConversationIds: [GROUP_ID]
      })
      await Promise.resolve()
    })

    expect(useAppStore.getState().activeView).toBe('terminal')
    expect(useAppStore.getState().activeGroupChat).toBeNull()
    expect(useAppStore.getState().groupChatTabs).toBeNull()
    expect(screen.queryByText('Riya Patel is now the group owner')).toBeNull()
  })

  it('shows the no-access deleted state with Back and no retry when a member is removed (refused)', async () => {
    const groupHistory = vi.fn(async (): Promise<ChatResult<GroupHistoryPage>> => ({
      ok: false,
      error: { kind: 'refused', reason: 'forbidden' }
    }))
    const { emitChanged } = installFakeChatApi({
      groupHistory,
      listDelegations: vi.fn(async () => ({ ok: true as const, value: [] }))
    })

    act(() => {
      useAppStore.setState({
        activeView: 'group-chat',
        activeGroupChat: { accountId: ME_ID, conversationId: GROUP_ID },
        groupChatTabs: { accountId: ME_ID, conversationIds: [GROUP_ID] }
      })
    })

    render(
      <TooltipProvider>
        <UnifiedGroupChatPage />
      </TooltipProvider>
    )

    await act(async () => {
      emitChanged({
        snapshot: makeReadySnapshot(1, []),
        touchedConversationIds: [GROUP_ID]
      })
      await Promise.resolve()
    })

    expect(screen.getByText('This group was deleted')).toBeTruthy()
    expect(screen.getByText('You may have been removed, or the group was closed.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('renders owner_transferred event preview in UnifiedGroupRow sidebar subtitle', () => {
    const ownerTransferredGroup: GroupConversationView = {
      ...SAMPLE_GROUP,
      members: SAMPLE_GROUP.members.map((m) =>
        m.accountId === ME_ID
          ? { ...m, membershipState: 'left', leftAt: '2026-12-09T04:10:00Z' }
          : { ...m, role: 'owner' }
      ),
      lastMessage: {
        clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde025'),
        senderId: ME_ID,
        senderKind: 'system',
        senderBotId: null,
        kind: 'event',
        body: 'Group ownership was transferred',
        metadata: {
          event: 'owner_transferred',
          actor_account_id: ME_ID,
          actor_display_name: 'Sam York',
          new_owner_account_id: PEER_ID,
          new_owner_display_name: 'Riya Patel'
        },
        createdAt: '2026-12-09T04:10:01Z',
        serverSeq: 4,
        state: 'read'
      }
    }

    render(
      <TooltipProvider>
        <UnifiedGroupRow
          group={ownerTransferredGroup}
          accountId={PEER_ID}
          localBots={[]}
          isActive={false}
          onSelect={() => {}}
          onManageMembers={() => {}}
        />
      </TooltipProvider>
    )

    expect(screen.getByText('Riya Patel is now the group owner')).toBeTruthy()
  })
})
