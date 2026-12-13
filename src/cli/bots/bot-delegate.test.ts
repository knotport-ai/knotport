import { afterEach, describe, expect, it, vi } from 'vitest'
import { KNOTPORT_AGENT_SESSION_ID_ENV } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  BotIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema,
  type ChatSnapshot
} from '../../shared/conversations/chat-view'
import { AccountIdSchema, type PeopleSnapshot } from '../../shared/conversations/people'
import { makeTestBot } from '../../main/bots/bot.test-fixture'
import * as botSessionTabs from '../../main/bots/bot-session-tabs'
import { extractPermittedSharedPeerBots } from '../../main/bots/shared-peer-bots'
import type { ChatService } from '../../main/people/chat/chat-service'
import {
  installActiveChatService,
  installActivePeopleService
} from '../../main/people/chat/chat-service-slot'
import type { PeopleService } from '../../main/people/people-service'
import { BOT_DELEGATE_METHOD } from '../../main/runtime/rpc/methods/bots-delegate'
import { BOT_METHODS } from '../../main/runtime/rpc/methods/bots'
import type { RpcContext } from '../../main/runtime/rpc/core'
import { BOT_HANDLERS } from './bot'
import { BOT_DELEGATE_HANDLERS } from './bot-delegate'

const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334455')
const CONV_ID_2 = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334466')
const DEL_ID = DelegationIdSchema.parse('0193a700-1111-7000-8000-000000000001')
const PARENT_ID = DelegationIdSchema.parse('0193a700-1111-7000-8000-000000000002')
const MSG_ID = ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff')
const BOT_A = BotIdSchema.parse('bot_alice')
const BOT_B = BotIdSchema.parse('bot_bob')
const BOT_B_OWNER_ONLY = BotIdSchema.parse('bot_bob_private')
const ALICE_ID = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const BOB_ID = AccountIdSchema.parse('acct_22222222222222222222222222222222')

function makeSharedSnapshots(): { chat: ChatSnapshot; people: PeopleSnapshot } {
  const avatar = {
    source: 'generated',
    style: 'gaze-3d',
    seed: 'seed',
    rendererVersion: 'gaze-3d-1',
    uploadedAsset: null,
    version: 1
  }
  const chat: ChatSnapshot = {
    status: 'ready',
    accountId: ALICE_ID,
    reachable: true,
    realtimeConnected: true,
    revision: 1,
    conversationsByPeer: {
      [BOB_ID]: {
        id: CONV_ID_2,
        peerAccountId: BOB_ID,
        peerActive: true,
        botMembers: [
          {
            kind: 'bot',
            botId: BOT_B_OWNER_ONLY,
            ownerAccountId: BOB_ID,
            invitedByAccountId: BOB_ID,
            displayName: 'Private Bot',
            avatarDescriptor: avatar,
            agentKind: 'codex',
            accessScope: 'participant_conversations',
            mentionableBy: 'owner',
            speakingMode: 'when_mentioned',
            membershipState: 'active',
            hostOnline: true,
            joinedAt: '2026-12-09T18:00:00Z',
            leftAt: null
          }
        ],
        latestSequence: 1,
        deliveredSequence: 1,
        readSequence: 1,
        peerDeliveredSequence: 1,
        peerReadSequence: 1,
        readOutboxSequence: 1,
        unreadCount: 0,
        lastMessage: null,
        updatedAt: '2026-12-09T18:00:00Z'
      }
    },
    groups: [
      {
        id: CONV_ID,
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
            accountId: BOB_ID,
            displayName: 'Sam York',
            avatarUrl: null,
            role: 'owner',
            membershipState: 'active',
            lastDeliveredSequence: 1,
            lastReadSequence: 1,
            joinedAt: '2026-12-09T18:00:00Z',
            leftAt: null
          }
        ],
        botMembers: [
          {
            kind: 'bot',
            botId: BOT_B,
            ownerAccountId: BOB_ID,
            invitedByAccountId: BOB_ID,
            displayName: 'Ask me anything',
            avatarDescriptor: avatar,
            agentKind: 'codex',
            accessScope: 'participant_conversations',
            mentionableBy: 'members',
            speakingMode: 'when_mentioned',
            membershipState: 'active',
            hostOnline: true,
            joinedAt: '2026-12-09T18:00:00Z',
            leftAt: null
          },
          {
            kind: 'bot',
            botId: BOT_A,
            ownerAccountId: ALICE_ID,
            invitedByAccountId: ALICE_ID,
            displayName: 'Ask me anything',
            avatarDescriptor: avatar,
            agentKind: 'codex',
            accessScope: 'participant_conversations',
            mentionableBy: 'members',
            speakingMode: 'when_mentioned',
            membershipState: 'active',
            hostOnline: true,
            joinedAt: '2026-12-09T18:00:00Z',
            leftAt: null
          }
        ],
        latestSequence: 1,
        deliveredSequence: 1,
        readSequence: 1,
        unreadCount: 0,
        needsYouCount: 0,
        lastMessage: null,
        sidebarOrder: null,
        updatedAt: '2026-12-09T18:00:00Z'
      }
    ]
  }
  const people: PeopleSnapshot = {
    status: 'ready',
    reachable: true,
    me: {
      kind: 'person',
      id: ALICE_ID,
      knotportId: 'alice',
      name: 'Alice',
      avatar: { source: 'generated', seed: 'a' }
    },
    contacts: [
      {
        since: '2026-12-01T00:00:00Z',
        person: {
          kind: 'person',
          id: BOB_ID,
          knotportId: 'shuy',
          name: 'Sam York',
          avatar: { source: 'generated', seed: 'b' }
        }
      }
    ],
    requests: [],
    presence: null,
    agentAccess: {}
  }
  return { chat, people }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  installActiveChatService(null)
  installActivePeopleService(null)
})

describe('bot delegate CLI and bots.delegate RPC', () => {
  it('forwards callerSessionId and flags from `knotport bot delegate` to `bots.delegate`', async () => {
    vi.stubEnv(KNOTPORT_AGENT_SESSION_ID_ENV, 'bot-group-member-1')
    const call = vi.fn(async () => ({
      result: {
        delegation: {
          id: DEL_ID,
          conversationId: CONV_ID,
          originMessageId: MSG_ID,
          clientOperationId: '0193a700-1111-7000-8000-000000000004',
          fromKind: 'bot' as const,
          fromAccountId: ALICE_ID,
          fromBotId: BOT_A,
          toKind: 'bot' as const,
          toAccountId: BOB_ID,
          toBotId: BOT_B,
          passedFromBotId: null,
          purpose: 'handoff' as const,
          subject: 'Verify staging',
          details: 'Check logs',
          passToOwner: true,
          state: 'requested' as const,
          resumeTo: null,
          questionText: null,
          questionAskerKind: null,
          questionAskerId: null,
          resultText: null,
          resultAttachmentIds: [],
          declineReason: null,
          version: 1,
          createdAt: '2026-12-09T19:00:00Z',
          updatedAt: '2026-12-09T19:00:00Z',
          settledAt: null
        },
        runId: 'run-123'
      }
    }))
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)

    await BOT_DELEGATE_HANDLERS['bot delegate']!({
      client: { call } as never,
      cwd: process.cwd(),
      json: false,
      flags: new Map<string, string | boolean | string[]>([
        ['conversation', CONV_ID],
        ['to-bot', BOT_B],
        ['subject', 'Verify staging'],
        ['brief', 'Check logs'],
        ['purpose', 'handoff'],
        ['parent', PARENT_ID]
      ])
    } as never)

    expect(call).toHaveBeenCalledWith('bots.delegate', {
      callerSessionId: 'bot-group-member-1',
      callerCwd: process.cwd(),
      conversationId: CONV_ID,
      toBotId: BOT_B,
      subject: 'Verify staging',
      brief: 'Check logs',
      purpose: 'handoff',
      parentDelegationId: PARENT_ID
    })
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Handed off to bot_bob'))
  })

  it('resolves calling Bot on host, enforces non-confined + anti-self-handoff, and submits bot_to_bot delegation', async () => {
    const botA = makeTestBot({ id: BOT_A, name: 'AliceBot' })
    vi.spyOn(botSessionTabs, 'botOfSession').mockImplementation((_bots, sessionId) =>
      sessionId === 'bot-group-member-1' ? botA : null
    )
    const createDelegation = vi.fn(async () => ({
      ok: true as const,
      value: {
        delegation: {
          id: DEL_ID,
          conversationId: CONV_ID,
          originMessageId: MSG_ID,
          clientOperationId: '0193a700-1111-7000-8000-000000000004',
          fromKind: 'bot' as const,
          fromAccountId: ALICE_ID,
          fromBotId: BOT_A,
          toKind: 'bot' as const,
          toAccountId: BOB_ID,
          toBotId: BOT_B,
          passedFromBotId: null,
          purpose: 'handoff' as const,
          subject: 'Verify staging',
          details: 'Check logs',
          passToOwner: true,
          state: 'requested' as const,
          resumeTo: null,
          questionText: null,
          questionAskerKind: null,
          questionAskerId: null,
          resultText: null,
          resultAttachmentIds: [],
          declineReason: null,
          version: 1,
          createdAt: '2026-12-09T19:00:00Z',
          updatedAt: '2026-12-09T19:00:00Z',
          settledAt: null
        },
        message: null,
        runId: 'run-456'
      }
    }))
    installActiveChatService({
      delegations: { create: createDelegation }
    } as unknown as ChatService)

    const ctx = {
      runtime: {
        bots: { assertEnabled: () => {}, list: () => [botA] },
        getSessionConfinementPolicy: () => null
      }
    } as unknown as RpcContext

    // Rejects confined session
    await expect(
      BOT_DELEGATE_METHOD.handler(
        {
          callerSessionId: 'bot-group-member-1-confined-abcdef012345',
          conversationId: CONV_ID,
          toBotId: BOT_B,
          subject: 'Blocked'
        },
        ctx
      )
    ).rejects.toThrow('Confined non-owner sessions cannot initiate bot-to-bot handoffs.')

    // Rejects self-handoff
    await expect(
      BOT_DELEGATE_METHOD.handler(
        {
          callerSessionId: 'bot-group-member-1',
          conversationId: CONV_ID,
          toBotId: BOT_A,
          subject: 'Self'
        },
        ctx
      )
    ).rejects.toThrow('A bot cannot delegate to itself.')

    // Valid bot_to_bot handoff
    const result = await BOT_DELEGATE_METHOD.handler(
      {
        callerSessionId: 'bot-group-member-1',
        conversationId: CONV_ID,
        toBotId: BOT_B,
        subject: 'Verify staging',
        brief: 'Check logs',
        purpose: 'handoff'
      },
      ctx
    )
    expect(createDelegation).toHaveBeenCalledWith({
      conversationId: CONV_ID,
      from: { kind: 'bot', bot_id: BOT_A },
      to: { kind: 'bot', bot_id: BOT_B },
      purpose: 'handoff',
      subject: 'Verify staging',
      details: 'Check logs'
    })
    expect(result).toMatchObject({ runId: 'run-456' })
  })

  it('lists permitted sharedPeerBots in bots.list and renders them in knotport bot list (text and --json)', async () => {
    const { chat, people } = makeSharedSnapshots()
    const peers = extractPermittedSharedPeerBots(chat, people)
    expect(peers).toEqual([
      {
        botId: BOT_B,
        name: 'Ask me anything',
        ownerAccountId: BOB_ID,
        ownerDisplayName: 'Sam York',
        ownerHandle: 'shuy',
        conversationId: CONV_ID,
        conversationKind: 'group',
        conversationTitle: 'test group',
        mentionableBy: 'members'
      }
    ])

    installActiveChatService({
      snapshot: () => chat,
      snapshotAsync: async () => chat
    } as unknown as ChatService)
    installActivePeopleService({
      snapshot: () => people
    } as unknown as PeopleService)

    const botsListMethod = BOT_METHODS.find((m) => m.name === 'bots.list')!
    const listed = (await botsListMethod.handler(
      null as never,
      {
        runtime: {
          bots: { listing: () => ({ bots: [], botsEnabled: true }) },
          getWebhooks: () => null,
          getConnectorCloud: () => null,
          getUIState: () => ({}),
          servesWithoutWindow: () => false,
          requireStore: () => ({ getSettings: () => ({}) })
        }
      } as unknown as RpcContext
    )) as { sharedPeerBots?: unknown[] }
    expect(listed.sharedPeerBots).toEqual(peers)

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const call = vi.fn(async () => ({
      result: { bots: [], sharedPeerBots: peers }
    }))
    await BOT_HANDLERS['bot list']!({
      client: { call } as never,
      json: false,
      flags: new Map()
    } as never)
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        `Shared peer bots (permitted for handoff):\n  Ask me anything  owner=Sam York  owner_handle=shuy  bot_id=${BOT_B}  in group "test group"  conversation=${CONV_ID}`
      )
    )

    logSpy.mockClear()
    await BOT_HANDLERS['bot list']!({
      client: { call } as never,
      json: true,
      flags: new Map()
    } as never)
    const printedJson = JSON.parse(String(logSpy.mock.calls[0]?.[0]))
    expect(printedJson.result.sharedPeerBots).toEqual(peers)
  })

  it('resolves Home Chat from_bot_id and auto-resolves unique conversationId + peer bot by name and owner', async () => {
    const { chat, people } = makeSharedSnapshots()
    const botA = makeTestBot({ id: BOT_A, name: 'Ask me anything' })
    vi.spyOn(botSessionTabs, 'botOfSession').mockImplementation((_bots, sessionId) =>
      sessionId === 'home-chat-session-1' ? botA : null
    )
    const createDelegation = vi.fn(async () => ({
      ok: true as const,
      value: {
        delegation: {
          id: DEL_ID,
          conversationId: CONV_ID,
          originMessageId: MSG_ID,
          clientOperationId: '0193a700-1111-7000-8000-000000000009',
          fromKind: 'bot' as const,
          fromAccountId: ALICE_ID,
          fromBotId: BOT_A,
          toKind: 'bot' as const,
          toAccountId: BOB_ID,
          toBotId: BOT_B,
          passedFromBotId: null,
          purpose: 'handoff' as const,
          subject: 'Handoff from Home Chat',
          details: 'Please check',
          passToOwner: true,
          state: 'requested' as const,
          resumeTo: null,
          questionText: null,
          questionAskerKind: null,
          questionAskerId: null,
          resultText: null,
          resultAttachmentIds: [],
          declineReason: null,
          version: 1,
          createdAt: '2026-12-09T19:00:00Z',
          updatedAt: '2026-12-09T19:00:00Z',
          settledAt: null
        },
        message: null,
        runId: 'run-home-1'
      }
    }))
    installActiveChatService({
      snapshot: () => chat,
      snapshotAsync: async () => chat,
      delegations: { create: createDelegation }
    } as unknown as ChatService)
    installActivePeopleService({
      snapshot: () => people
    } as unknown as PeopleService)

    const ctx = {
      runtime: {
        bots: { assertEnabled: () => {}, list: () => [botA] },
        getSessionConfinementPolicy: () => null
      }
    } as unknown as RpcContext

    // Omit --conversation and resolve target peer Bot by name + --owner from a Home Chat session!
    const result = await BOT_DELEGATE_METHOD.handler(
      {
        callerSessionId: 'home-chat-session-1',
        toBotId: 'Ask me anything',
        owner: 'Sam York',
        subject: 'Handoff from Home Chat',
        brief: 'Please check'
      },
      ctx
    )
    expect(createDelegation).toHaveBeenCalledWith({
      conversationId: CONV_ID,
      from: { kind: 'bot', bot_id: BOT_A },
      to: { kind: 'bot', bot_id: BOT_B },
      purpose: 'handoff',
      subject: 'Handoff from Home Chat',
      details: 'Please check'
    })
    expect(result).toMatchObject({ runId: 'run-home-1' })
  })
})
