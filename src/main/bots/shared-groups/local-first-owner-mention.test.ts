import { describe, expect, it, vi } from 'vitest'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type GroupBotMemberView,
  type GroupConversationView,
  type MessageView
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import {
  buildUnifiedGroupMentionCandidates,
  resolveGroupMentionsForSend
} from '../../../renderer/src/components/bots/unified-group-mentions'
import { localFirstDirectChatBots } from '../../../renderer/src/components/people/direct-chat-bot-mention-resolve'
import type { ChatService } from '../../people/chat/chat-service'
import { ChatServiceAgentRunBridge } from '../../people/chat/chat-service-agent-runs'
import type { ChatSyncClient } from '../../people/chat/chat-sync-client'
import type { WithSyncAuth } from '../../people/people-service'
import { makeTestBot } from '../bot.test-fixture'
import { createDesktopSharedGroupBotRunner } from './desktop-shared-group-bot-runner'
import { createInMemoryNonOwnerTrustStore } from './non-owner-trust-store'
import { deterministicOfflineReplyMessageId } from './shared-group-bot-turn-prompt'

const OWNER_ID = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const PEER_ID = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const DM_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const GROUP_CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334488')
const TRIGGER_CLIENT_ID = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440011')
const TRIGGER_SERVER_ID = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff')
const NON_OWNER_SERVER_ID = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddee99')
const RUN_ID = '0193a610-3300-7000-8001-112233445577'
const NON_OWNER_RUN_ID = '0193a610-3300-7000-8001-112233445588'
const LEASE_TOKEN = '8d4c3b2a-1111-7222-8333-445566778899'
const LOCAL_BOT_ID = BotIdSchema.parse('bot_local_helper')
const PEER_BOT_ID = BotIdSchema.parse('bot_peer_helper')
const AUTH = { baseUrl: 'https://cloud.example', accessToken: 'knotport_cs_test' }
const withAuth: WithSyncAuth = async (call) => ({ status: 'ok', value: await call(AUTH) })

function makePeerBotMember(): GroupBotMemberView {
  return {
    kind: 'bot',
    botId: PEER_BOT_ID,
    ownerAccountId: PEER_ID,
    invitedByAccountId: PEER_ID,
    displayName: 'Peer Helper',
    avatarDescriptor: {
      source: 'generated',
      style: 'gaze-3d',
      seed: 'peer',
      rendererVersion: 'gaze-3d-v1',
      uploadedAsset: null,
      version: 1
    },
    agentKind: 'claude',
    accessScope: 'participant_conversations',
    membershipState: 'active',
    speakingMode: 'when_mentioned',
    mentionableBy: 'members',
    hostOnline: true,
    joinedAt: '2026-12-08T10:00:00.000Z',
    leftAt: null
  }
}

function makeFakeDesktopChat(options?: {
  serverToClient?: Map<string, typeof TRIGGER_CLIENT_ID>
  recentMessages?: MessageView[]
}) {
  const agentRuns = new ChatServiceAgentRunBridge(() => null)
  vi.spyOn(agentRuns, 'readLocalRecentMessages').mockResolvedValue(options?.recentMessages ?? [])
  vi.spyOn(agentRuns, 'resolveTriggerClientMessageId').mockImplementation(
    async (_convId, serverId) => options?.serverToClient?.get(serverId) ?? null
  )
  const enqueuedReplies: {
    conversationId: string
    clientId: string
    senderBotId: string
    body: string
    metadata?: Record<string, unknown>
  }[] = []
  const group: GroupConversationView = {
    id: GROUP_CONV_ID,
    kind: 'group',
    title: 'Design Group',
    groupAvatarAsset: null,
    origin: 'native',
    syncState: 'pending_create',
    folderWorkspaceId: null,
    speakingMode: 'when_mentioned',
    members: [
      {
        kind: 'person',
        accountId: OWNER_ID,
        displayName: 'Owner',
        avatarUrl: null,
        role: 'owner',
        membershipState: 'active',
        lastDeliveredSequence: 1,
        lastReadSequence: 1,
        joinedAt: '2026-12-08T10:00:00.000Z',
        leftAt: null
      }
    ],
    botMembers: [makePeerBotMember()],
    closedAt: null,
    closedByAccountId: null,
    needsYouCount: 0,
    sidebarOrder: null,
    latestSequence: 1,
    deliveredSequence: 1,
    readSequence: 1,
    unreadCount: 0,
    lastMessage: null,
    updatedAt: '2026-12-08T10:00:00.000Z'
  }
  const chatDouble = {
    agentRuns,
    snapshot: () => ({
      status: 'ready' as const,
      accountId: OWNER_ID,
      reachable: false,
      conversationsByPeer: {
        [PEER_ID]: {
          id: DM_CONV_ID,
          peerAccountId: PEER_ID,
          peerActive: true,
          botMembers: [makePeerBotMember()],
          latestSequence: 1,
          deliveredSequence: 1,
          readSequence: 1,
          peerDeliveredSequence: 1,
          peerReadSequence: 1,
          readOutboxSequence: 1,
          unreadCount: 0,
          lastMessage: null,
          updatedAt: '2026-12-08T10:00:00.000Z'
        }
      },
      groups: [group],
      activeAgentRuns: agentRuns.snapshotActiveRuns(),
      endedAgentRuns: agentRuns.snapshotEndedRuns(),
      revision: 1
    }),
    history: vi.fn(async () => ({
      ok: true as const,
      value: {
        conversationId: DM_CONV_ID,
        messages: [
          {
            clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440099'),
            serverId: NON_OWNER_SERVER_ID,
            serverSeq: 2,
            conversationId: DM_CONV_ID,
            senderId: PEER_ID,
            senderKind: 'person' as const,
            senderBotId: null,
            kind: 'text' as const,
            body: '@LocalHelper run shell command',
            mentions: [],
            metadata: {},
            createdAt: '2026-12-08T10:01:00.000Z',
            state: 'sent' as const,
            failureReason: null,
            version: 1,
            editedAt: null,
            deletedAt: null,
            isMine: false
          }
        ],
        hasMore: false
      }
    })),
    groups: { groupHistory: vi.fn(async () => ({ ok: true as const, value: { messages: [] } })) },
    enqueueLocalBotReply: vi.fn(async (args) => {
      enqueuedReplies.push(args)
      const stubReply: MessageView = {
        clientId: args.clientId,
        serverId: null,
        serverSeq: null,
        conversationId: args.conversationId,
        senderId: OWNER_ID,
        senderKind: 'bot',
        senderBotId: args.senderBotId,
        kind: 'bot_reply',
        body: args.body,
        mentions: [],
        metadata: args.metadata ?? {},
        createdAt: '2026-12-08T10:00:01.000Z',
        state: 'queued',
        failureReason: null,
        version: 1,
        editedAt: null
      }
      return { ok: true as const, value: stubReply }
    })
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: narrow test double implementing only the ChatService members used by createDesktopSharedGroupBotRunner.
  const chat = chatDouble as unknown as ChatService
  return { chat, agentRuns, enqueuedReplies, group }
}

describe('local-first owner bot mentions, execution, deduplication, and non-owner isolation', () => {
  it('executes owner mentions locally in 1:1 DM and Group offline, persists reply, and deduplicates against cloud relay', async () => {
    const serverToClient = new Map([[TRIGGER_SERVER_ID, TRIGGER_CLIENT_ID]])
    const { chat, agentRuns, enqueuedReplies } = makeFakeDesktopChat({ serverToClient })
    const runTurn = vi.fn(async () => ({ replyText: 'Local-first answer.' }))
    const claimAgentRun = vi.fn(async (): Promise<ClaimedAgentRunSnapshot> => ({
      run_id: RUN_ID,
      conversation_id: DM_CONV_ID,
      trigger_message_id: TRIGGER_SERVER_ID,
      delegation_id: null,
      bot_id: LOCAL_BOT_ID,
      owner_account_id: OWNER_ID,
      requester_account_id: OWNER_ID,
      trigger_kind: 'mention',
      frozen_identity: {
        conversation_id: DM_CONV_ID,
        trigger_message_id: TRIGGER_SERVER_ID,
        trigger_message_sequence: 1,
        bot_id: LOCAL_BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: OWNER_ID,
        requester_display_name: 'Owner',
        is_owner_request: true,
        is_requester_owner_contact: true,
        trigger_kind: 'mention',
        joined_in: false
      },
      state: 'claimed',
      claimed_device_id: 'dev-1',
      lease_token: LEASE_TOKEN,
      lease_expires_at: '2026-12-08T10:10:00.000Z',
      lease_attempts: 1,
      current_step_label: null,
      started_at: '2026-12-08T10:00:00.000Z',
      created_at: '2026-12-08T10:00:00.000Z'
    }))
    const completeAgentRun = vi.fn(async () => ({
      ...(await claimAgentRun()),
      state: 'quiet' as const,
      reply_message_id: null,
      failure_code: null,
      offline_notified_at: null,
      completed_at: '2026-12-08T10:00:02.000Z'
    }))
    const sendMessage = vi.fn()
    const chatClientDouble = {
      listPendingAgentRuns: vi.fn(async () => []),
      claimAgentRun,
      heartbeatAgentRun: vi.fn(),
      completeAgentRun,
      sendMessage
    }
    const handle = createDesktopSharedGroupBotRunner({
      chat,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: narrow test double implementing only the ChatSyncClient methods exercised by this test.
      chatClient: chatClientDouble as unknown as ChatSyncClient,
      withAuth,
      getDeviceId: () => 'dev-1',
      listBots: () => [
        makeTestBot({ id: LOCAL_BOT_ID, name: 'LocalHelper', agent: 'claude' }),
        // Colliding local bot ID owned by peer in conversation must never be hijacked locally.
        makeTestBot({ id: PEER_BOT_ID, name: 'Peer Helper', agent: 'claude' })
      ],
      runtimeAdapter: { runTurn, stopSession: vi.fn() }
    })

    // 1. Owner mentions their local bot in 1:1 DM while offline / unsynced.
    agentRuns.dispatchOwnerMessageEnqueued({
      accountId: OWNER_ID,
      conversationId: DM_CONV_ID,
      clientMessageId: TRIGGER_CLIENT_ID,
      body: '@LocalHelper @Peer Helper summarize',
      mentions: [
        { kind: 'bot', botId: LOCAL_BOT_ID, label: 'LocalHelper' },
        { kind: 'bot', botId: PEER_BOT_ID, label: 'Peer Helper' }
      ]
    })
    await vi.waitFor(() => expect(enqueuedReplies).toHaveLength(1))
    expect(runTurn).toHaveBeenCalledTimes(1)
    expect(enqueuedReplies[0]).toMatchObject({
      conversationId: DM_CONV_ID,
      clientId: deterministicOfflineReplyMessageId(DM_CONV_ID, TRIGGER_CLIENT_ID, LOCAL_BOT_ID),
      senderBotId: LOCAL_BOT_ID,
      body: 'Local-first answer.',
      metadata: {
        offline_own_bot_reply: true,
        answers_client_message_id: TRIGGER_CLIENT_ID
      }
    })
    expect(agentRuns.snapshotActiveRuns()[DM_CONV_ID]).toBeUndefined()

    // 2. Cloud relay subsequently delivers agent_run.queued for the same owner message:
    // must NOT execute a second time and must settle the redundant cloud lease quietly.
    agentRuns.dispatchAgentRunEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        trigger_message_id: TRIGGER_SERVER_ID,
        delegation_id: null,
        bot_id: LOCAL_BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: OWNER_ID,
        trigger_kind: 'mention',
        state: 'queued',
        created_at: '2026-12-08T10:00:00.000Z'
      }
    })
    await vi.waitFor(() => expect(completeAgentRun).toHaveBeenCalledTimes(1))
    expect(runTurn).toHaveBeenCalledTimes(1)
    expect(sendMessage).not.toHaveBeenCalled()
    expect(completeAgentRun).toHaveBeenCalledWith(AUTH, {
      runId: RUN_ID,
      leaseToken: LEASE_TOKEN,
      outcome: 'quiet'
    })

    // 3. Owner mentions local bot in a pending/unsynced Group Chat: executes locally immediately.
    const groupTriggerId = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440022')
    agentRuns.dispatchOwnerMessageEnqueued({
      accountId: OWNER_ID,
      conversationId: GROUP_CONV_ID,
      clientMessageId: groupTriggerId,
      body: '@LocalHelper draft agenda',
      mentions: [{ kind: 'bot', botId: LOCAL_BOT_ID, label: 'LocalHelper' }]
    })
    await vi.waitFor(() => expect(enqueuedReplies).toHaveLength(2))
    expect(runTurn).toHaveBeenCalledTimes(2)
    expect(enqueuedReplies[1]).toMatchObject({
      conversationId: GROUP_CONV_ID,
      senderBotId: LOCAL_BOT_ID,
      body: 'Local-first answer.'
    })

    handle.dispose()
  })

  it('preserves strict non-owner confinement and never treats non-owner cloud runs as local owner turns', async () => {
    const { chat, agentRuns } = makeFakeDesktopChat()
    let observedConfined: boolean | undefined
    const runTurn = vi.fn(async (input) => {
      observedConfined = input.policy.confined
      return { replyText: 'Confined response.' }
    })
    const claimedNonOwner: ClaimedAgentRunSnapshot = {
      run_id: NON_OWNER_RUN_ID,
      conversation_id: DM_CONV_ID,
      trigger_message_id: NON_OWNER_SERVER_ID,
      delegation_id: null,
      bot_id: LOCAL_BOT_ID,
      owner_account_id: OWNER_ID,
      requester_account_id: PEER_ID,
      trigger_kind: 'mention',
      frozen_identity: {
        conversation_id: DM_CONV_ID,
        trigger_message_id: NON_OWNER_SERVER_ID,
        trigger_message_sequence: 2,
        bot_id: LOCAL_BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: PEER_ID,
        requester_display_name: 'Peer',
        is_owner_request: false,
        is_requester_owner_contact: true,
        trigger_kind: 'mention',
        joined_in: false
      },
      state: 'claimed',
      claimed_device_id: 'dev-1',
      lease_token: LEASE_TOKEN,
      lease_expires_at: '2026-12-08T10:10:00.000Z',
      lease_attempts: 1,
      current_step_label: null,
      started_at: '2026-12-08T10:01:00.000Z',
      created_at: '2026-12-08T10:01:00.000Z'
    }
    const sendMessage = vi.fn(async () => ({}))
    const nonOwnerChatClientDouble = {
      listPendingAgentRuns: vi.fn(async () => []),
      claimAgentRun: vi.fn(async () => claimedNonOwner),
      heartbeatAgentRun: vi.fn(async () => claimedNonOwner),
      completeAgentRun: vi.fn(),
      sendMessage
    }
    const handle = createDesktopSharedGroupBotRunner({
      chat,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: narrow test double implementing only the ChatSyncClient methods exercised by this test.
      chatClient: nonOwnerChatClientDouble as unknown as ChatSyncClient,
      withAuth,
      getDeviceId: () => 'dev-1',
      trustStore: createInMemoryNonOwnerTrustStore({ [LOCAL_BOT_ID]: [PEER_ID] }),
      listBots: () => [makeTestBot({ id: LOCAL_BOT_ID, name: 'LocalHelper', agent: 'claude' })],
      runtimeAdapter: { runTurn, stopSession: vi.fn() }
    })

    agentRuns.dispatchAgentRunEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: NON_OWNER_RUN_ID,
        conversation_id: DM_CONV_ID,
        trigger_message_id: NON_OWNER_SERVER_ID,
        delegation_id: null,
        bot_id: LOCAL_BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: PEER_ID,
        trigger_kind: 'mention',
        state: 'queued',
        created_at: '2026-12-08T10:01:00.000Z'
      }
    })
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1))
    expect(observedConfined).toBe(true)
    handle.dispose()
  })

  it('lists and resolves local unpaused bots in DM and Group chats without cloud registration', () => {
    const localBot = makeTestBot({ id: LOCAL_BOT_ID, name: 'LocalHelper' })
    const pausedBot = makeTestBot({ id: 'bot_paused_one', name: 'PausedHelper', paused: true })
    const peerCollision = makeTestBot({ id: PEER_BOT_ID, name: 'CopiedPeer' })

    const eligible = localFirstDirectChatBots([localBot, pausedBot, peerCollision], {
      registeredIds: [],
      peerOwnedBotIds: new Set([PEER_BOT_ID])
    })
    expect(eligible.map((b) => b.id)).toEqual([LOCAL_BOT_ID])

    const { group } = makeFakeDesktopChat()
    // Without inviteEligibleIds (offline / unregistered), local unpaused bot is directly pickable without blocking invite modal.
    const candidates = buildUnifiedGroupMentionCandidates(
      group,
      OWNER_ID,
      'local',
      eligible,
      new Set()
    )
    expect(candidates).toMatchObject([
      { kind: 'bot', botId: LOCAL_BOT_ID, isOwnedBySelf: true, needsInvite: false }
    ])

    const resolved = resolveGroupMentionsForSend({
      trimmed: '@LocalHelper please help',
      pendingMentions: [],
      group,
      selfAccountId: OWNER_ID,
      ownLocalBots: eligible
    })
    expect(resolved).toEqual([{ kind: 'bot', botId: LOCAL_BOT_ID, label: 'LocalHelper' }])
  })
})
