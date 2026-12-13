// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { ChatApi } from '../../../../preload/api/chat/chat-api'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type ChatChangedEvent,
  type ChatSnapshot,
  type GroupConversationView,
  type MessageMentionView,
  type MessageView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { resetChatClientStoreForTest } from '../people/chat-client-store'
import UnifiedGroupChatPage from './UnifiedGroupChatPage'
import { UnifiedGroupRow } from './UnifiedGroupRow'

const ME_ID = AccountIdSchema.parse('acct_e4874ae8546e43cb89a730d57f5b614d')
const PEER_ID = AccountIdSchema.parse('acct_5d884990581e4edf822a8bc5c99e2dfa')
const GROUP_ID = ConversationIdSchema.parse('cd0fb549-750c-4fb0-82f4-04b5fba19f42')
const SHU_BOT = BotIdSchema.parse('bot_shu_assistant')
const RIYA_BOT = BotIdSchema.parse('bot_riya_assistant')

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => []
}))

function makeBot(
  botId: ReturnType<typeof BotIdSchema.parse>,
  ownerAccountId: typeof ME_ID,
  displayName: string,
  membershipState: 'active' | 'left'
) {
  return {
    kind: 'bot' as const,
    botId,
    ownerAccountId,
    invitedByAccountId: ownerAccountId,
    displayName,
    avatarDescriptor: {
      source: 'generated',
      style: 'gaze-3d',
      seed: botId,
      rendererVersion: null,
      uploadedAsset: null,
      version: 1
    },
    agentKind: 'claude',
    accessScope: 'participant_conversations' as const,
    mentionableBy: 'members' as const,
    speakingMode: 'conversation' as const,
    membershipState,
    hostOnline: true,
    joinedAt: '2026-12-09T04:05:10Z',
    leftAt: membershipState === 'left' ? '2026-12-09T04:12:00Z' : null
  }
}

const BASE_GROUP: GroupConversationView = {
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
      displayName: 'C UFishAI',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 2,
      lastReadSequence: 2,
      joinedAt: '2026-12-09T04:05:10Z',
      leftAt: null
    }
  ],
  botMembers: [
    makeBot(SHU_BOT, ME_ID, 'Shu Bot', 'active'),
    makeBot(RIYA_BOT, PEER_ID, 'Ask me anything', 'active')
  ],
  latestSequence: 2,
  deliveredSequence: 2,
  readSequence: 2,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: null,
  updatedAt: '2026-12-09T04:06:00Z'
}

const BASE_MESSAGES: MessageView[] = [
  {
    clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde001'),
    serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde002'),
    conversationId: GROUP_ID,
    serverSeq: 1,
    senderId: PEER_ID,
    senderKind: 'person',
    kind: 'text',
    body: 'Hello group',
    createdAt: '2026-12-09T04:05:30Z',
    state: 'read',
    failureReason: null
  }
]

function installFakeChatApi(overrides: {
  initialSnapshot: ChatSnapshot
  groupHistory: ChatApi['groupHistory']
  send?: ChatApi['send']
}) {
  const listeners = new Set<(event: ChatChangedEvent) => void>()
  const api = {
    snapshot: vi.fn(async () => overrides.initialSnapshot),
    onChanged: vi.fn((cb: (event: ChatChangedEvent) => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    }),
    groupHistory: overrides.groupHistory,
    listDelegations: vi.fn(async () => ({ ok: true as const, value: [] })),
    markRead: vi.fn(async () => ({ ok: true as const, value: undefined })),
    send: overrides.send ?? vi.fn(),
    retry: vi.fn(),
    discard: vi.fn()
  } as unknown as ChatApi
  ;(window as unknown as { api?: { chat?: ChatApi } }).api = { chat: api }
  return {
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
})

describe('UnifiedGroupChat departure sync & 403 error UX', () => {
  it('live-updates departure event line, member count, mosaic, and @mention candidates when another member quits', async () => {
    const leftEventMsg: MessageView = {
      clientId: ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde099'),
      serverId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde100'),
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
        target_display_name: 'Sam York',
        removed_bot_ids: [SHU_BOT]
      },
      createdAt: '2026-12-09T04:12:00Z',
      state: 'read',
      failureReason: null
    }
    const afterLeaveGroup: GroupConversationView = {
      ...BASE_GROUP,
      latestSequence: 3,
      members: BASE_GROUP.members.map((m) =>
        m.accountId === ME_ID
          ? { ...m, membershipState: 'left', leftAt: '2026-12-09T04:12:00Z' }
          : { ...m, role: 'owner' }
      ),
      botMembers: [
        makeBot(SHU_BOT, ME_ID, 'Shu Bot', 'left'),
        makeBot(RIYA_BOT, PEER_ID, 'Ask me anything', 'active')
      ],
      lastMessage: {
        clientId: leftEventMsg.clientId,
        senderId: ME_ID,
        senderKind: 'system',
        senderBotId: null,
        kind: 'event',
        body: leftEventMsg.body,
        metadata: leftEventMsg.metadata,
        createdAt: leftEventMsg.createdAt,
        serverSeq: 3,
        state: 'read'
      }
    }

    let currentGroup = BASE_GROUP
    let currentMessages = [...BASE_MESSAGES]
    const sendMock = vi.fn(
      async (args: {
        conversationId: typeof GROUP_ID
        clientId: ReturnType<typeof ClientMessageIdSchema.parse>
        text: string
        mentions?: readonly MessageMentionView[]
        metadata?: Record<string, unknown>
      }) => ({
        ok: true as const,
        value: {
          clientId: args.clientId,
          serverId: null,
          conversationId: args.conversationId,
          serverSeq: null,
          senderId: PEER_ID,
          senderKind: 'person' as const,
          kind: 'text' as const,
          body: args.text,
          mentions: args.mentions ? [...args.mentions] : [],
          createdAt: '2026-12-09T04:13:00Z',
          state: 'queued' as const,
          failureReason: null
        }
      })
    )
    const peerSnapshot = (revision: number, group: GroupConversationView): ChatSnapshot => ({
      status: 'ready',
      accountId: PEER_ID,
      reachable: true,
      realtimeConnected: true,
      conversationsByPeer: {},
      groups: [group],
      revision
    })

    const { emitChanged } = installFakeChatApi({
      initialSnapshot: peerSnapshot(1, BASE_GROUP),
      groupHistory: vi.fn(async () => ({
        ok: true as const,
        value: {
          conversation: currentGroup,
          messages: currentMessages,
          nextBeforeSequence: null,
          hasMore: false
        }
      })),
      send: sendMock
    })

    act(() => {
      useAppStore.setState({
        activeView: 'group-chat',
        activeGroupChat: { accountId: PEER_ID, conversationId: GROUP_ID },
        groupChatTabs: { accountId: PEER_ID, conversationIds: [GROUP_ID] }
      })
    })

    const { container, rerender } = render(
      <TooltipProvider>
        <UnifiedGroupRow
          group={currentGroup}
          accountId={PEER_ID}
          localBots={[]}
          isActive
          onSelect={() => {}}
          onManageMembers={() => {}}
        />
        <UnifiedGroupChatPage />
      </TooltipProvider>
    )

    await act(async () => {
      emitChanged({
        snapshot: peerSnapshot(1, BASE_GROUP),
        touchedConversationIds: [GROUP_ID]
      })
      await Promise.resolve()
    })

    expect(container.querySelector('[data-unified-group-member-count]')?.textContent).toBe(
      '2 people · 2 bots'
    )
    expect(container.querySelectorAll('[data-mosaic-tile]')).toHaveLength(4)

    currentGroup = afterLeaveGroup
    currentMessages = [...BASE_MESSAGES, leftEventMsg]
    await act(async () => {
      emitChanged({
        snapshot: peerSnapshot(2, afterLeaveGroup),
        touchedConversationIds: [GROUP_ID],
        pushedMessages: [leftEventMsg]
      })
      await Promise.resolve()
    })
    rerender(
      <TooltipProvider>
        <UnifiedGroupRow
          group={afterLeaveGroup}
          accountId={PEER_ID}
          localBots={[]}
          isActive
          onSelect={() => {}}
          onManageMembers={() => {}}
        />
        <UnifiedGroupChatPage />
      </TooltipProvider>
    )

    expect(
      container.querySelector(`[data-group-event-line="${leftEventMsg.clientId}"]`)?.textContent
    ).toBe('Sam York left the group')
    expect(container.querySelector('[data-unified-group-member-count]')?.textContent).toBe(
      '1 person · 1 bot'
    )
    expect(container.querySelectorAll('[data-mosaic-tile]')).toHaveLength(2)

    const textarea = container.querySelector('textarea')!
    fireEvent.change(textarea, { target: { value: '@', selectionStart: 1 } })
    const picker = screen.getByTestId('unified-group-mention-picker')
    expect(picker.textContent).not.toContain('Sam York')
    expect(picker.textContent).not.toContain('Shu Bot')
    expect(picker.textContent).toContain('@Ask me anything')

    fireEvent.click(picker.querySelector(`[data-mention-key="bot:${RIYA_BOT}"]`)!)
    fireEvent.change(textarea, {
      target: { value: '@Ask me anything hi', selectionStart: 19 }
    })
    fireEvent.keyDown(textarea, { key: 'Enter' })
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: GROUP_ID,
        text: '@Ask me anything hi',
        mentions: [{ kind: 'bot', botId: RIYA_BOT, label: 'Ask me anything' }]
      })
    )
  })
})
