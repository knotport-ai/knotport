import { vi } from 'vitest'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type ChatSnapshot
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { ChatServiceAgentRunBridge } from '../../people/chat/chat-service-agent-runs'
import type { ChatService } from '../../people/chat/chat-service'
import { ConversationChangeFeed } from '../../people/chat/conversation-change-feed'
import type { WithSyncAuth } from '../../people/people-service'

const OWNER_ID = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER_ID = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const DM_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const MSG_ID = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff')
const CLIENT_MSG_ID = ClientMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeef0')
const RUN_ID = '0193a610-3300-7000-8001-112233445566'
const LEASE_TOKEN = '8d4c3b2a-1111-7222-8333-445566778899'
const BOT_ID = BotIdSchema.parse('bot_research')

const AUTH = { baseUrl: 'https://cloud.example', accessToken: 'knotport_cs_test' }
const withAuth: WithSyncAuth = async (call) => ({ status: 'ok', value: await call(AUTH) })

function makeClaimedRun(overrides: Partial<ClaimedAgentRunSnapshot> = {}): ClaimedAgentRunSnapshot {
  return {
    run_id: RUN_ID,
    conversation_id: DM_CONV_ID,
    trigger_message_id: MSG_ID,
    delegation_id: null,
    bot_id: BOT_ID,
    owner_account_id: OWNER_ID,
    requester_account_id: OWNER_ID,
    trigger_kind: 'mention',
    frozen_identity: {
      conversation_id: DM_CONV_ID,
      trigger_message_id: MSG_ID,
      trigger_message_sequence: 2,
      bot_id: BOT_ID,
      owner_account_id: OWNER_ID,
      requester_account_id: OWNER_ID,
      requester_display_name: 'Owner',
      is_owner_request: true,
      is_requester_owner_contact: true,
      trigger_kind: 'mention',
      joined_in: false
    },
    state: 'claimed',
    claimed_device_id: 'dev_desktop_1',
    lease_token: LEASE_TOKEN,
    lease_expires_at: '2026-12-08T19:10:45.000Z',
    lease_attempts: 1,
    current_step_label: null,
    started_at: '2026-12-08T19:10:00.120Z',
    created_at: '2026-12-08T19:10:00.000Z',
    ...overrides
  }
}

function makeFakeChat(options?: { deviceId?: string | null }): {
  chat: ChatService
  agentRuns: ChatServiceAgentRunBridge
  changedConversationIds: string[]
  setDeviceId: (deviceId: string | null) => void
} {
  const changedConversationIds: string[] = []
  const bindings = new Map<string, string>()
  let deviceId: string | null =
    options && 'deviceId' in options ? (options.deviceId ?? null) : 'dev_desktop_1'
  const fakeStore = {
    ready: async () => {},
    acknowledgeSentMessage: async () => null,
    getBotSessionBinding: async (conversationId: string, botId: string) =>
      bindings.get(`${conversationId}:${botId}`) ?? null,
    setBotSessionBinding: async (conversationId: string, botId: string, sessionId: string) => {
      bindings.set(`${conversationId}:${botId}`, sessionId)
    }
  }
  const agentRuns = new ChatServiceAgentRunBridge(
    () => (deviceId !== null ? ({ deviceId, store: fakeStore } as never) : null),
    (conversationId) => changedConversationIds.push(conversationId)
  )
  const snapshot: ChatSnapshot = {
    status: 'ready',
    accountId: OWNER_ID,
    reachable: true,
    realtimeConnected: true,
    conversationsByPeer: {},
    groups: [],
    revision: 1
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the runner calls only the chat methods stubbed here.
  const chat = {
    agentRuns,
    conversationChanges: new ConversationChangeFeed(),
    snapshot: () => snapshot,
    history: vi.fn(async () => ({
      ok: true as const,
      value: {
        conversation: {
          id: DM_CONV_ID,
          peerAccountId: PEER_ID,
          peerActive: true,
          latestSequence: 2,
          deliveredSequence: 2,
          readSequence: 2,
          peerDeliveredSequence: 2,
          peerReadSequence: 2,
          readOutboxSequence: 2,
          unreadCount: 0,
          lastMessage: null,
          updatedAt: '2026-12-08T19:10:00.000Z'
        },
        messages: [
          {
            clientId: CLIENT_MSG_ID,
            serverId: MSG_ID,
            conversationId: DM_CONV_ID,
            serverSeq: 2,
            senderId: OWNER_ID,
            senderKind: 'person' as const,
            kind: 'text' as const,
            body: '@Research Bot summarize the PR',
            createdAt: '2026-12-08T19:10:00.000Z',
            state: 'sent' as const,
            failureReason: null
          }
        ],
        nextBeforeSequence: null,
        hasMore: false
      }
    })),
    groups: {
      groupHistory: vi.fn()
    }
  } as unknown as ChatService
  return {
    chat,
    agentRuns,
    changedConversationIds,
    setDeviceId: (next: string | null) => {
      deviceId = next
    }
  }
}

export {
  AUTH,
  BOT_ID,
  CLIENT_MSG_ID,
  DM_CONV_ID,
  MSG_ID,
  OWNER_ID,
  PEER_ID,
  RUN_ID,
  makeClaimedRun,
  makeFakeChat,
  withAuth
}
