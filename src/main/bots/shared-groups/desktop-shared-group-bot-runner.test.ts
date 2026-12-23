import { describe, expect, it, vi } from 'vitest'
import type { AgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  type ChatSnapshot,
  type MessageView
} from '../../../shared/conversations/chat-view'
import type { ChatSyncClient } from '../../people/chat/chat-sync-client'
import { makeTestBot } from '../bot.test-fixture'
import { botRulesBlock } from '../bot-preamble'
import { resolveEffectiveSharedBotSessionId } from './desktop-bot-runtime-adapter'
import {
  createDesktopSharedGroupBotRunner,
  type DesktopBotRuntimeAdapter
} from './desktop-shared-group-bot-runner'
import {
  listPermittedPeerBotsInConversation,
  readDesktopConversationContext
} from './desktop-shared-group-bot-context'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import { buildSharedConversationTurnPrompt } from './shared-group-bot-turn-prompt'

import {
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
} from './desktop-shared-group-bot-runner.test-fixture'

// The folder is made under the real home, which tests never touch.
vi.mock('./conversation-shared-folder', () => ({
  prepareConversationSharedFolder: async () => null
}))

describe('createDesktopSharedGroupBotRunner', () => {
  it('handles agent_run.queued via handleSyncEvent, streams sanitized step labels, and sends bot reply', async () => {
    const { chat, agentRuns } = makeFakeChat()
    const heartbeats: { stepLabel?: string | null }[] = []
    const sentReplies: { body: string; runId: string }[] = []
    const chatClient = {
      listPendingAgentRuns: vi.fn(async () => []),
      claimAgentRun: vi.fn(async () => makeClaimedRun()),
      heartbeatAgentRun: vi.fn(async (_auth, args) => {
        heartbeats.push({ stepLabel: args.stepLabel })
        return { lease_expires_at: '2026-12-08T19:11:00.000Z', state: 'working' as const }
      }),
      completeAgentRun: vi.fn(),
      sendMessage: vi.fn(async (_auth, args) => {
        sentReplies.push({ body: args.body, runId: args.runId ?? '' })
        return {}
      })
    } as unknown as ChatSyncClient

    const bot = makeTestBot({ id: BOT_ID, name: 'Research Bot', agent: 'claude' })
    const runtimeAdapter: DesktopBotRuntimeAdapter = {
      runTurn: vi.fn(async (input) => {
        input.callbacks.onStepEvent({ kind: 'tool', toolName: 'read_file' })
        return { replyText: 'Here is the **PR summary**.' }
      }),
      stopSession: vi.fn(async () => {})
    }

    const errors: unknown[] = []
    const handle = createDesktopSharedGroupBotRunner({
      chat,
      chatClient,
      withAuth,
      listBots: () => [bot],
      runtimeAdapter,
      onError: (err) => errors.push(err)
    })

    agentRuns.dispatchAgentRunEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        trigger_message_id: MSG_ID,
        delegation_id: null,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: OWNER_ID,
        trigger_kind: 'mention',
        state: 'queued',
        created_at: '2026-12-08T19:10:00.000Z'
      }
    })

    await vi.waitFor(() => {
      expect(sentReplies).toHaveLength(1)
    })

    expect(errors).toEqual([])
    expect(chatClient.claimAgentRun).toHaveBeenCalledTimes(1)
    expect(heartbeats.some((h) => h.stepLabel === 'Reading conversation')).toBe(true)
    expect(sentReplies[0]).toEqual({ body: 'Here is the **PR summary**.', runId: RUN_ID })

    handle.dispose()
  })

  it('recovers pending runs via catchUpPendingRuns on onSignedIn and aborts + stops session on cancel', async () => {
    const { chat, agentRuns } = makeFakeChat()
    const pendingRun: AgentRunSnapshot = {
      ...makeClaimedRun(),
      state: 'queued',
      claimed_device_id: null,
      lease_expires_at: null,
      lease_attempts: 0,
      reply_message_id: null,
      failure_code: null,
      offline_notified_at: null,
      completed_at: null
    }
    const chatClient = {
      listPendingAgentRuns: vi.fn(async () => [pendingRun]),
      claimAgentRun: vi.fn(async () => makeClaimedRun()),
      heartbeatAgentRun: vi.fn(async () => ({
        lease_expires_at: '2026-12-08T19:11:00.000Z',
        state: 'working' as const
      })),
      completeAgentRun: vi.fn(),
      sendMessage: vi.fn()
    } as unknown as ChatSyncClient

    const bot = makeTestBot({ id: BOT_ID, name: 'Research Bot', agent: 'claude' })
    let turnStarted!: () => void
    const started = new Promise<void>((resolve) => {
      turnStarted = resolve
    })
    const stopSession = vi.fn(async () => {})
    const runtimeAdapter: DesktopBotRuntimeAdapter = {
      runTurn: vi.fn(
        (input) =>
          new Promise<{ replyText: string }>((_resolve, reject) => {
            turnStarted()
            input.signal.addEventListener('abort', () => reject(new Error('Aborted')), {
              once: true
            })
          })
      ),
      stopSession
    }

    const handle = createDesktopSharedGroupBotRunner({
      chat,
      chatClient,
      withAuth,
      listBots: () => [bot],
      runtimeAdapter,
      onError: () => {}
    })

    await handle.onSignedIn()
    await started

    expect(chatClient.listPendingAgentRuns).toHaveBeenCalledTimes(1)
    expect(chatClient.listPendingAgentRuns).toHaveBeenCalledWith(AUTH, {
      deviceId: 'dev_desktop_1'
    })
    expect(chatClient.claimAgentRun).toHaveBeenCalledTimes(1)
    // Claim + heartbeat mirror locally into ChatServiceAgentRunBridge even without WS agent_run.queued.
    expect(agentRuns.snapshotActiveRuns()[DM_CONV_ID]).toEqual([
      expect.objectContaining({
        runId: RUN_ID,
        botId: BOT_ID,
        state: 'working',
        stepLabel: 'Reading conversation'
      })
    ])

    agentRuns.dispatchAgentRunEvent({
      kind: 'agent_run.canceled',
      canceled: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        trigger_message_id: MSG_ID,
        delegation_id: null,
        canceled_by_account_id: OWNER_ID,
        canceled_at: '2026-12-08T19:10:05.000Z'
      }
    })

    await vi.waitFor(() => {
      expect(stopSession).toHaveBeenCalledTimes(1)
    })

    handle.dispose()
  })

  it('projects active runs in ChatServiceAgentRunBridge across queued, progress, and completed events', () => {
    const { agentRuns, changedConversationIds } = makeFakeChat()

    agentRuns.dispatchAgentRunEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        trigger_message_id: MSG_ID,
        delegation_id: null,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: OWNER_ID,
        trigger_kind: 'mention',
        state: 'queued',
        created_at: '2026-12-08T19:10:00.000Z'
      }
    })
    expect(agentRuns.snapshotActiveRuns()[DM_CONV_ID]).toEqual([
      expect.objectContaining({
        runId: RUN_ID,
        botId: BOT_ID,
        state: 'queued',
        stepLabel: null
      })
    ])

    agentRuns.dispatchAgentRunEvent({
      kind: 'agent_run.progress',
      progress: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        trigger_message_id: MSG_ID,
        delegation_id: null,
        state: 'working',
        started_at: '2026-12-08T19:10:01.000Z',
        step_label: 'Reading files',
        lease_expires_at: '2026-12-08T19:10:45.000Z'
      }
    })
    expect(agentRuns.snapshotActiveRuns()[DM_CONV_ID]).toEqual([
      expect.objectContaining({
        runId: RUN_ID,
        state: 'working',
        stepLabel: 'Reading files'
      })
    ])

    agentRuns.dispatchAgentRunEvent({
      kind: 'agent_run.completed',
      completed: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        trigger_message_id: MSG_ID,
        delegation_id: null,
        outcome: 'completed',
        reply_message_id: MSG_ID,
        failure_code: null,
        completed_at: '2026-12-08T19:10:12.000Z'
      }
    })
    expect(agentRuns.snapshotActiveRuns()[DM_CONV_ID]).toBeUndefined()
    expect(agentRuns.snapshotEndedRuns()[DM_CONV_ID]).toEqual([
      {
        runId: RUN_ID,
        botId: BOT_ID,
        outcome: 'completed',
        replyMessageId: MSG_ID,
        triggerMessageId: MSG_ID
      }
    ])
    expect(changedConversationIds).toEqual([DM_CONV_ID, DM_CONV_ID, DM_CONV_ID])
  })

  it('isolates confined non-owner turns onto distinct session IDs and injects Knotport Network CLI guidance for owner turns only', () => {
    const ownerFrozen = makeClaimedRun().frozen_identity
    const ownerPolicy = resolveTurnToolPolicy(ownerFrozen, { ownerCwd: '/bot-home' })
    const peerFrozen = {
      ...ownerFrozen,
      requester_account_id: PEER_ID,
      requester_display_name: 'Peer',
      is_owner_request: false
    }
    const peerPolicy = resolveTurnToolPolicy(peerFrozen, { ownerCwd: '/bot-home' })

    const ownerSessionId = resolveEffectiveSharedBotSessionId(
      'bot-group-member-base',
      ownerPolicy,
      'claude'
    )
    const peerSessionId = resolveEffectiveSharedBotSessionId(
      'bot-group-member-base',
      peerPolicy,
      'claude'
    )
    expect(ownerSessionId).toBe('bot-group-member-base')
    expect(peerSessionId).toMatch(/^bot-group-member-base-confined-[0-9a-f]{12}$/)
    expect(peerSessionId).not.toBe(ownerSessionId)

    const ownerPrompt = buildSharedConversationTurnPrompt({
      conversationKind: 'direct',
      conversationTitle: 'Direct message',
      botName: 'Ask me anything',
      frozenIdentity: ownerFrozen,
      policy: ownerPolicy,
      triggerText: 'Publish my kordi.ai overview to knotport network',
      recentMessages: [],
      peerBots: [
        {
          botId: BotIdSchema.parse('bot_peer_open'),
          name: 'BobOpenBot',
          ownerDisplayName: 'Bob'
        }
      ],
      memoryScope: {
        scopeDir: '/scope',
        memoryFilePath: '/scope/MEMORY.md',
        filesDir: '/scope/files',
        sharedDir: peerPolicy.cwd
      }
    })
    // The owner's results go where a member's turn can change them.
    expect(ownerPrompt).toContain(`shared_dir: ${peerPolicy.cwd}`)
    expect(ownerPrompt).toContain('<knotport_network_cli>')
    expect(ownerPrompt).toContain('network publish')
    expect(ownerPrompt).toContain('network discover')
    expect(ownerPrompt).toContain('<shared_chat_items>')
    expect(ownerPrompt).toContain('<permitted_peer_bots>')
    expect(ownerPrompt).toContain('Do not promise to report back')
    expect(ownerPrompt).toContain('bot_peer_open')
    expect(ownerPrompt).toContain(`bot delegate --conversation ${DM_CONV_ID}`)
    expect(ownerPrompt).toMatch(/bot discuss --conversation .+ reply with only NO_REPLY\./)

    const peerPrompt = buildSharedConversationTurnPrompt({
      conversationKind: 'direct',
      conversationTitle: 'Direct message',
      botName: 'Ask me anything',
      frozenIdentity: peerFrozen,
      policy: peerPolicy,
      triggerText: 'Publish my doc to knotport network',
      recentMessages: [],
      peerBots: [
        {
          botId: BotIdSchema.parse('bot_peer_open'),
          name: 'BobOpenBot',
          ownerDisplayName: 'Bob'
        },
        {
          botId: BotIdSchema.parse('bot_own_helper'),
          name: 'OwnHelper',
          ownerDisplayName: 'You',
          sameOwner: true
        }
      ]
    })
    expect(peerPrompt).not.toContain('<knotport_network_cli>')
    expect(peerPrompt).not.toContain('<shared_chat_items>')
    // A member may reach other people's Bots; the owner's own would take the request as the owner's.
    expect(peerPrompt).toContain('bot_peer_open')
    expect(peerPrompt).not.toContain('bot_own_helper')
    expect(peerPrompt).toContain('confined_non_owner_mode: true')

    const preamble = botRulesBlock('antigravity')
    expect(preamble).toContain('Non-owner requests')
    expect(preamble).toContain('help --search <words>')
    expect(preamble).toContain('skills list')
  })

  it('propagates triggering message thread metadata onto sendBotReply and active run tracking so thread @Bot replies never leak to main room', async () => {
    const { chat, agentRuns } = makeFakeChat()
    const threadMeta = {
      thread: {
        version: 1,
        id: 'thread_topic_42',
        title: 'Release check',
        anchor_message_id: 'msg-anchor-9'
      }
    }
    vi.mocked(chat.history).mockResolvedValue({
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
            body: '@Research Bot check this thread',
            metadata: threadMeta,
            createdAt: '2026-12-08T19:10:00.000Z',
            state: 'sent' as const,
            failureReason: null
          }
        ],
        nextBeforeSequence: null,
        hasMore: false
      }
    })

    const sentPayloads: { metadata?: Record<string, unknown>; body: string }[] = []
    let observedActiveRunThreadId: string | null | undefined
    const chatClient = {
      listPendingAgentRuns: vi.fn(async () => []),
      claimAgentRun: vi.fn(async () => makeClaimedRun()),
      heartbeatAgentRun: vi.fn(async () => ({
        lease_expires_at: '2026-12-08T19:11:00.000Z',
        state: 'working' as const
      })),
      completeAgentRun: vi.fn(),
      sendMessage: vi.fn(async (_auth, args) => {
        sentPayloads.push({ body: args.body, metadata: args.metadata })
        return {
          conversation_id: args.conversationId,
          client_message_id: args.clientMessageId,
          metadata: args.metadata
        }
      })
    } as unknown as ChatSyncClient

    const recordedMirrors: unknown[] = []
    vi.spyOn(agentRuns, 'recordBotReplyMessage').mockImplementation(async (snap) => {
      recordedMirrors.push(snap)
      return null
    })

    const bot = makeTestBot({ id: BOT_ID, name: 'Research Bot', agent: 'claude' })
    const runtimeAdapter: DesktopBotRuntimeAdapter = {
      runTurn: vi.fn(async () => {
        observedActiveRunThreadId = agentRuns.snapshotActiveRuns()[DM_CONV_ID]?.[0]?.threadId
        return { replyText: 'Reply scoped to thread!' }
      }),
      stopSession: vi.fn(async () => undefined)
    }

    const handle = createDesktopSharedGroupBotRunner({
      chat,
      chatClient,
      withAuth,
      listBots: () => [bot],
      runtimeAdapter
    })

    agentRuns.dispatchAgentRunEvent({
      kind: 'agent_run.queued',
      run: {
        run_id: RUN_ID,
        conversation_id: DM_CONV_ID,
        trigger_message_id: MSG_ID,
        delegation_id: null,
        bot_id: BOT_ID,
        owner_account_id: OWNER_ID,
        requester_account_id: OWNER_ID,
        trigger_kind: 'mention',
        state: 'queued',
        created_at: '2026-12-08T19:10:00.000Z'
      }
    })

    await vi.waitFor(() => {
      expect(sentPayloads).toHaveLength(1)
    })

    expect(observedActiveRunThreadId).toBe('thread_topic_42')
    expect(sentPayloads[0]?.body).toBe('Reply scoped to thread!')
    expect(sentPayloads[0]?.metadata).toMatchObject({
      answers_message_id: MSG_ID,
      thread: {
        version: 1,
        id: 'thread_topic_42',
        title: 'Release check',
        anchor_message_id: 'msg-anchor-9'
      }
    })
    expect(recordedMirrors).toHaveLength(1)
    expect((recordedMirrors[0] as { metadata?: Record<string, unknown> }).metadata).toMatchObject({
      thread: { id: 'thread_topic_42' }
    })

    handle.dispose()
  })

  it('discovers only active permitted peer Bots (mentionable_by=members or own, excluding self) in conversation context', async () => {
    const { chat } = makeFakeChat()
    const ownPeerBot = BotIdSchema.parse('bot_own_helper')
    const peerMembersBot = BotIdSchema.parse('bot_peer_members')
    const peerOwnerOnlyBot = BotIdSchema.parse('bot_peer_private')
    const removedBot = BotIdSchema.parse('bot_removed')
    const conversationsByPeer: Extract<ChatSnapshot, { status: 'ready' }>['conversationsByPeer'] =
      {}
    conversationsByPeer[PEER_ID] = {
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
      updatedAt: '2026-12-08T19:10:00.000Z',
      botMembers: [
        {
          kind: 'bot',
          botId: BOT_ID,
          ownerAccountId: OWNER_ID,
          invitedByAccountId: OWNER_ID,
          displayName: 'Research Bot',
          avatarDescriptor: {
            source: 'generated',
            style: 'gaze-3d',
            seed: 'self',
            rendererVersion: 'gaze-3d-1',
            uploadedAsset: null,
            version: 1
          },
          agentKind: 'claude',
          accessScope: 'participant_conversations',
          mentionableBy: 'members',
          speakingMode: 'conversation',
          membershipState: 'active',
          hostOnline: true,
          joinedAt: '2026-12-08T19:00:00Z',
          leftAt: null
        },
        {
          kind: 'bot',
          botId: ownPeerBot,
          ownerAccountId: OWNER_ID,
          invitedByAccountId: OWNER_ID,
          displayName: 'Own Helper',
          avatarDescriptor: {
            source: 'generated',
            style: 'gaze-3d',
            seed: 'own',
            rendererVersion: 'gaze-3d-1',
            uploadedAsset: null,
            version: 1
          },
          agentKind: 'claude',
          accessScope: 'participant_conversations',
          mentionableBy: 'owner',
          speakingMode: 'conversation',
          membershipState: 'active',
          hostOnline: true,
          joinedAt: '2026-12-08T19:00:00Z',
          leftAt: null
        },
        {
          kind: 'bot',
          botId: peerMembersBot,
          ownerAccountId: PEER_ID,
          invitedByAccountId: PEER_ID,
          displayName: 'Bob Open Bot',
          avatarDescriptor: {
            source: 'generated',
            style: 'gaze-3d',
            seed: 'open',
            rendererVersion: 'gaze-3d-1',
            uploadedAsset: null,
            version: 1
          },
          agentKind: 'claude',
          accessScope: 'participant_conversations',
          mentionableBy: 'members',
          speakingMode: 'conversation',
          membershipState: 'active',
          hostOnline: true,
          joinedAt: '2026-12-08T19:00:00Z',
          leftAt: null
        },
        {
          kind: 'bot',
          botId: peerOwnerOnlyBot,
          ownerAccountId: PEER_ID,
          invitedByAccountId: PEER_ID,
          displayName: 'Bob Private Bot',
          avatarDescriptor: {
            source: 'generated',
            style: 'gaze-3d',
            seed: 'priv',
            rendererVersion: 'gaze-3d-1',
            uploadedAsset: null,
            version: 1
          },
          agentKind: 'claude',
          accessScope: 'participant_conversations',
          mentionableBy: 'owner',
          speakingMode: 'conversation',
          membershipState: 'active',
          hostOnline: true,
          joinedAt: '2026-12-08T19:00:00Z',
          leftAt: null
        },
        {
          kind: 'bot',
          botId: removedBot,
          ownerAccountId: PEER_ID,
          invitedByAccountId: PEER_ID,
          displayName: 'Removed Bot',
          avatarDescriptor: {
            source: 'generated',
            style: 'gaze-3d',
            seed: 'rem',
            rendererVersion: 'gaze-3d-1',
            uploadedAsset: null,
            version: 1
          },
          agentKind: 'claude',
          accessScope: 'participant_conversations',
          mentionableBy: 'members',
          speakingMode: 'conversation',
          membershipState: 'removed',
          hostOnline: false,
          joinedAt: '2026-12-08T19:00:00Z',
          leftAt: '2026-12-08T19:05:00Z'
        }
      ]
    }
    const snapshot: ChatSnapshot = {
      status: 'ready',
      accountId: OWNER_ID,
      reachable: true,
      realtimeConnected: true,
      conversationsByPeer,
      groups: [],
      revision: 2
    }
    vi.spyOn(chat, 'snapshot').mockReturnValue(snapshot)

    const peers = listPermittedPeerBotsInConversation({
      chat,
      conversationId: DM_CONV_ID,
      selfBotId: BOT_ID,
      resolveAccountName: (id) => (id === PEER_ID ? 'Bob' : null)
    })
    expect(peers).toEqual([
      { botId: ownPeerBot, name: 'Own Helper', ownerDisplayName: 'You', sameOwner: true },
      { botId: peerMembersBot, name: 'Bob Open Bot', ownerDisplayName: 'Bob' }
    ])

    const ctx = await readDesktopConversationContext({
      chat,
      conversationId: DM_CONV_ID,
      triggerMessageId: MSG_ID,
      selfBotId: BOT_ID,
      resolveAccountName: (id) => (id === PEER_ID ? 'Bob' : null)
    })
    expect(ctx.peerBots).toEqual(peers)
    expect(ctx.coMentionedBots).toBeUndefined()

    const trigger: MessageView = {
      clientId: ClientMessageIdSchema.parse('0193a600-1122-7000-8abc-0011223346f1'),
      serverId: MSG_ID,
      serverSeq: 1,
      conversationId: DM_CONV_ID,
      senderId: OWNER_ID,
      senderKind: 'person',
      senderBotId: null,
      kind: 'text',
      body: '@Me @Bob Open Bot @Removed Bot compare notes',
      mentions: [BOT_ID, peerMembersBot, removedBot].map((botId) => ({ kind: 'bot', botId })),
      createdAt: '2026-12-08T19:10:00Z',
      state: 'delivered',
      failureReason: null
    }
    vi.spyOn(chat, 'history').mockResolvedValue({
      ok: true,
      value: {
        conversation: conversationsByPeer[PEER_ID]!,
        messages: [trigger],
        hasMore: false,
        nextBeforeSequence: null
      }
    })
    const both = await readDesktopConversationContext({
      chat,
      conversationId: DM_CONV_ID,
      triggerMessageId: MSG_ID,
      selfBotId: BOT_ID
    })
    // Neither itself nor a bot that has left.
    expect(both.coMentionedBots).toEqual([{ botId: peerMembersBot, name: 'Bob Open Bot' }])
  })

  it('skips cold-start pending run polling until realtime supplies the cloud deviceId', async () => {
    const { chat, agentRuns, setDeviceId } = makeFakeChat({ deviceId: null })
    const chatClient = {
      listPendingAgentRuns: vi.fn(async () => []),
      claimAgentRun: vi.fn(),
      heartbeatAgentRun: vi.fn(),
      completeAgentRun: vi.fn(),
      sendMessage: vi.fn()
    } as unknown as ChatSyncClient
    const bot = makeTestBot({ id: BOT_ID, name: 'Research Bot', agent: 'claude' })
    const runtimeAdapter: DesktopBotRuntimeAdapter = {
      runTurn: vi.fn(async () => ({ replyText: 'ok' })),
      stopSession: vi.fn(async () => {})
    }

    const handle = createDesktopSharedGroupBotRunner({
      chat,
      chatClient,
      withAuth,
      listBots: () => [bot],
      runtimeAdapter,
      onError: () => {}
    })

    // Cold-start onSignedIn before realtime connects must NOT poll with a fake desktop-<hostname> deviceId.
    await handle.onSignedIn()
    expect(chatClient.listPendingAgentRuns).not.toHaveBeenCalled()

    // Once realtime delivers the real cloud deviceId and connects, catchUpPendingRuns polls with it.
    setDeviceId('dev_cloud_live_1')
    agentRuns.dispatchRealtimeConnected('dev_cloud_live_1')
    await vi.waitFor(() => {
      expect(chatClient.listPendingAgentRuns).toHaveBeenCalledTimes(1)
    })
    expect(chatClient.listPendingAgentRuns).toHaveBeenCalledWith(AUTH, {
      deviceId: 'dev_cloud_live_1'
    })

    handle.dispose()
  })
})
