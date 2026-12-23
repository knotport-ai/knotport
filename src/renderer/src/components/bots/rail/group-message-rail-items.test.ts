import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../shared/bots/bot-group'
import type { BotGroupRoomRow } from '../../../../../shared/bots/bot-group-room-order'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema,
  type GroupConversationView,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import {
  extractBotGroupRailItems,
  extractUnifiedGroupRailItems,
  groupRailTickCapacity
} from './group-message-rail-items'

const SHU = AccountIdSchema.parse('acct_11111111111111111111111111111111')
const LIN = AccountIdSchema.parse('acct_22222222222222222222222222222222')
const MAYA = AccountIdSchema.parse('acct_33333333333333333333333333333333')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const BOT_ID = BotIdSchema.parse('bot_reviewer')

const GROUP: GroupConversationView = {
  id: CONV_ID,
  kind: 'group',
  title: 'Release crew',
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
      accountId: SHU,
      displayName: 'Shu',
      avatarUrl: null,
      role: 'owner',
      membershipState: 'active',
      lastDeliveredSequence: 1,
      lastReadSequence: 1,
      joinedAt: '2026-11-20T09:00:00.000Z',
      leftAt: null
    },
    {
      kind: 'person',
      accountId: LIN,
      displayName: 'Lin',
      avatarUrl: 'https://example.com/lin.png',
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 1,
      lastReadSequence: 1,
      joinedAt: '2026-11-20T09:00:00.000Z',
      leftAt: null
    },
    {
      kind: 'person',
      accountId: MAYA,
      displayName: 'Maya',
      avatarUrl: null,
      role: 'member',
      membershipState: 'active',
      lastDeliveredSequence: 1,
      lastReadSequence: 1,
      joinedAt: '2026-11-20T09:00:00.000Z',
      leftAt: null
    }
  ],
  botMembers: [
    {
      kind: 'bot',
      botId: BOT_ID,
      ownerAccountId: SHU,
      invitedByAccountId: SHU,
      displayName: 'Reviewer',
      avatarDescriptor: {
        source: 'generated',
        style: 'gaze-3d',
        seed: 'rev',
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
      joinedAt: '2026-11-20T09:00:00.000Z',
      leftAt: null
    }
  ],
  latestSequence: 5,
  deliveredSequence: 5,
  readSequence: 5,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: 0,
  updatedAt: '2026-11-20T09:10:00.000Z'
}

function makeMessage(suffix: string, overrides: Partial<MessageView>): MessageView {
  return {
    clientId: ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-446655440${suffix}`),
    serverId: ServerMessageIdSchema.parse(`0193a601-2200-7000-9001-aabbccdde${suffix}`),
    conversationId: CONV_ID,
    serverSeq: Number(suffix),
    senderId: SHU,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body: 'Hello',
    createdAt: `2026-11-20T09:0${suffix.slice(-1)}:00.000Z`,
    state: 'read',
    failureReason: null,
    ...overrides
  }
}

describe('extractUnifiedGroupRailItems', () => {
  it('extracts multi-user messages, @Bot requests with paired replies, and delegations while ignoring system events', () => {
    const delegationId = DelegationIdSchema.parse('660e8400-e29b-41d4-a716-446655440999')
    const messages: MessageView[] = [
      makeMessage('101', {
        senderKind: 'system',
        kind: 'event',
        body: ''
      }),
      makeMessage('102', {
        senderId: LIN,
        body: 'Morning folks!\nLine two of greeting\nLine three ignored'
      }),
      makeMessage('103', {
        senderId: MAYA,
        body: 'Hey @Reviewer please inspect the SQLite migration',
        mentions: [{ kind: 'bot', botId: BOT_ID, label: 'Reviewer' }]
      }),
      makeMessage('104', {
        senderId: SHU,
        senderKind: 'bot',
        senderBotId: BOT_ID,
        kind: 'bot_reply',
        body: '```ts\nconst ignored = 1\n```\nMigration looks safe.\nIndex covers conversation_id.'
      }),
      makeMessage('105', {
        senderId: SHU,
        body: 'Let us ship the release candidate.'
      })
    ]

    const delegations: DelegationView[] = [
      {
        id: delegationId,
        conversationId: CONV_ID,
        originMessageId: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccdde888'),
        clientOperationId: '770e8400-e29b-41d4-a716-446655440888',
        fromKind: 'person',
        fromAccountId: SHU,
        fromBotId: null,
        toKind: 'bot',
        toAccountId: SHU,
        toBotId: BOT_ID,
        passedFromBotId: null,
        purpose: 'handoff',
        subject: 'Verify release artifacts',
        details: 'Check macOS DMG checksum',
        passToOwner: true,
        state: 'done',
        resumeTo: null,
        questionText: null,
        questionAskerKind: null,
        questionAskerId: null,
        resultText: 'All checksums verified.',
        resultAttachmentIds: [],
        declineReason: null,
        version: 2,
        createdAt: '2026-11-20T09:06:00.000Z',
        updatedAt: '2026-11-20T09:07:00.000Z',
        settledAt: '2026-11-20T09:07:00.000Z'
      }
    ]

    const items = extractUnifiedGroupRailItems({
      group: GROUP,
      accountId: SHU,
      messages,
      delegations,
      attachmentText: () => ''
    })

    expect(items).toHaveLength(4)

    expect(items[0]).toMatchObject({
      senderId: LIN,
      senderName: 'Lin',
      senderAvatarUrl: 'https://example.com/lin.png',
      isSelf: false,
      senderRole: 'member',
      requestKind: 'message',
      mentionedBotNames: [],
      promptPreview: 'Morning folks! Line two of greeting'
    })

    expect(items[1]).toMatchObject({
      senderId: MAYA,
      senderName: 'Maya',
      isSelf: false,
      senderRole: 'member',
      requestKind: 'bot_request',
      mentionedBotNames: ['Reviewer'],
      promptPreview: 'Hey @Reviewer please inspect the SQLite migration',
      replyPreview: 'Migration looks safe. Index covers conversation_id.'
    })

    expect(items[2]).toMatchObject({
      senderId: SHU,
      senderName: 'Shu',
      isSelf: true,
      senderRole: 'self',
      requestKind: 'message',
      promptPreview: 'Let us ship the release candidate.'
    })

    expect(items[3]).toMatchObject({
      id: `delegation:${delegationId}`,
      scrollKey: delegationId,
      senderId: SHU,
      isSelf: true,
      senderRole: 'self',
      requestKind: 'delegation',
      mentionedBotNames: ['Reviewer'],
      promptPreview: 'Verify release artifacts',
      replyPreview: 'All checksums verified.'
    })
  })
})

describe('extractUnifiedGroupRailItems message coverage', () => {
  const extract = (messages: MessageView[]) =>
    extractUnifiedGroupRailItems({
      group: GROUP,
      accountId: SHU,
      messages,
      attachmentText: (message) => (message.metadata?.attachments ? 'Voice message' : '')
    })
  const botReply = (hex: string, body: string, metadata?: Record<string, unknown>): MessageView =>
    makeMessage(hex, {
      senderId: SHU,
      senderKind: 'bot',
      senderBotId: BOT_ID,
      kind: 'bot_reply',
      body,
      metadata
    })

  it('names media-only messages and skips blank and deleted ones', () => {
    const items = extract([
      makeMessage('201', { senderId: LIN, body: '', metadata: { attachments: [{}] } }),
      makeMessage('202', { senderId: LIN, body: '  \n ' }),
      makeMessage('203', {
        senderId: LIN,
        body: 'Gone',
        deletedAt: '2026-11-20T09:07:00.000Z'
      }),
      makeMessage('204', { senderId: LIN, body: 'Caption', metadata: { attachments: [{}] } })
    ])
    expect(items.map((item) => item.promptPreview)).toEqual(['Voice message', 'Caption'])
  })

  it('previews what a forward says, not its plain-text wrapper', () => {
    const forwarded = { version: 1, sender_name: 'Maya', body: 'Ship it on Thursday' }
    const [item] = extract([
      makeMessage('211', {
        senderId: LIN,
        body: 'Forwarded from Maya:\nShip it on Thursday',
        metadata: { forwarded }
      })
    ])
    expect(item?.promptPreview).toBe('Ship it on Thursday')
  })

  it('pairs the first bot reply with its prompt and gives every further one its own stop', () => {
    const prompt = makeMessage('221', { senderId: LIN, body: 'Is the build green?' })
    const items = extract([
      botReply('220', 'Earlier answer'),
      prompt,
      makeMessage('222', { senderId: MAYA, body: 'Lunch?' }),
      botReply('223', 'All green.', { trigger_message_id: prompt.serverId }),
      botReply('224', 'Deployed too.', { trigger_message_id: prompt.serverId })
    ])
    expect(items.map((item) => [item.senderName, item.promptPreview, item.replyPreview])).toEqual([
      ['Reviewer', 'Earlier answer', undefined],
      ['Lin', 'Is the build green?', 'All green.'],
      ['Maya', 'Lunch?', undefined],
      ['Reviewer', 'Deployed too.', undefined]
    ])
    expect(items[0]).toMatchObject({ senderId: BOT_ID, senderRole: 'bot', isSelf: false })
  })
})

describe('extractBotGroupRailItems', () => {
  it('extracts owner messages, @Bot turns, detached replies, and bot peer requests', () => {
    const bot: Bot = {
      id: 'bot-a',
      name: 'Planner',
      hostId: 'local',
      folder: 'planner',
      folderWorkspaceId: 'w-a',
      agent: 'claude',
      avatar: null,
      paused: false,
      notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
      members: [],
      slack: null,
      chatSessionId: null,
      linear: null,
      github: null,
      createdAt: 1,
      updatedAt: 1
    }
    const group: BotGroup = {
      id: 'bg-1',
      name: 'Core',
      hostId: 'local',
      revision: 1,
      createdAt: 1,
      folder: 'core',
      folderWorkspaceId: 'w-core',
      speaking: 'when_mentioned',
      members: [{ botId: 'bot-a', sessionId: 'sess-a' }]
    }
    const rows: BotGroupRoomRow[] = [
      {
        id: 'm1',
        groupId: 'bg-1',
        sequence: 1,
        author: { kind: 'owner' },
        text: 'Quick status check for the team',
        createdAt: 1000,
        turns: []
      },
      {
        id: 'm2',
        groupId: 'bg-1',
        sequence: 2,
        author: { kind: 'owner' },
        text: '@Planner draft the rollout steps',
        createdAt: 2000,
        turns: [
          {
            operationId: 'op-1',
            botId: 'bot-a',
            botName: 'Planner',
            avatar: null,
            agent: 'claude',
            sessionId: 'sess-a',
            reply: null
          }
        ]
      },
      {
        id: 'reply:op-1',
        groupId: 'bg-1',
        sequence: 2,
        author: { kind: 'bot', id: 'bot-a', name: 'Planner' },
        text: '',
        createdAt: 2500,
        detached: true,
        turns: [
          {
            operationId: 'op-1',
            botId: 'bot-a',
            botName: 'Planner',
            avatar: null,
            agent: 'claude',
            sessionId: 'sess-a',
            reply: '1. Run preflight\n2. Canary deploy'
          }
        ]
      },
      {
        id: 'm3',
        groupId: 'bg-1',
        sequence: 3,
        author: { kind: 'bot', id: 'bot-a', name: 'Planner' },
        requester: { id: 'bot-b', name: 'Reviewer' },
        text: 'Please review the canary config',
        createdAt: 3000,
        turns: [
          {
            operationId: 'op-2',
            botId: 'bot-a',
            botName: 'Planner',
            avatar: null,
            agent: 'claude',
            sessionId: 'sess-a',
            reply: 'Config looks clean.'
          }
        ]
      }
    ]

    const items = extractBotGroupRailItems({
      group,
      bots: [bot],
      messages: rows,
      viewerDisplayName: 'Shu'
    })

    expect(items).toHaveLength(3)
    expect(items[0]).toMatchObject({
      id: 'm1',
      isSelf: true,
      senderRole: 'self',
      senderName: 'Shu',
      requestKind: 'message'
    })
    expect(items[1]).toMatchObject({
      id: 'm2',
      isSelf: true,
      requestKind: 'bot_request',
      mentionedBotNames: ['Planner'],
      replyPreview: 'Run preflight Canary deploy'
    })
    expect(items[2]).toMatchObject({
      id: 'm3',
      isSelf: false,
      senderRole: 'bot',
      requestKind: 'delegation',
      promptPreview: 'Please review the canary config',
      replyPreview: 'Config looks clean.'
    })
  })
})

describe('groupRailTickCapacity', () => {
  it('keeps the centered rail below the floating chat actions in a short pane', () => {
    expect(groupRailTickCapacity(600)).toBe(20)
    const short = 289
    const railHeight = groupRailTickCapacity(short) * 11 + 24
    expect((short - railHeight) / 2).toBeGreaterThanOrEqual(48)
  })
})
