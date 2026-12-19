// Deterministic synthetic dataset for the Track B long-chat DOM & memory benchmark.
import type {
  DirectConversationView,
  GroupConversationView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import type { ChatImageAttachment } from '../../../../shared/conversations/chat-attachments'
import { FIXTURE_NOW, fixtureContacts } from '../../component-fixtures/fixture-people'
import type { ContactView } from './people-view-model'
import {
  BENCH_IMAGE_DIMENSIONS,
  BENCH_IMAGE_RAW_BYTES,
  buildUniqueBenchPngDataUrl
} from './conversation-transcript-memory-bench-png'

export const BENCH_ME_ID = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
export const BENCH_BOT_ID = BotIdSchema.parse('bot_bench_assistant')
export const BENCH_PAGE_SIZE = 200

function padHex(value: number, width: number): string {
  return Math.max(0, Math.floor(value)).toString(16).padStart(width, '0').slice(-width)
}

export function makeBenchUuid(prefix: string, chatIndex: number, seq: number): string {
  return `${prefix}-${padHex(chatIndex + 1, 4)}-7000-8000-${padHex(seq, 12)}`
}

export type BenchChatDataset = {
  chatIndex: number
  contact: ContactView
  directConversation: DirectConversationView
  groupConversation: GroupConversationView
  directMessages: MessageView[]
  groupMessages: MessageView[]
}

function buildMessageBody(
  chatIndex: number,
  seq: number,
  prevMessage: MessageView | null,
  peerName: string
): { body: string; isBot: boolean; metadata?: Record<string, unknown> } {
  const bucket = (seq - 1) % 20
  const loremToken = seq % 5 === 0 ? ' lorem' : ''
  if (bucket < 12) {
    return {
      isBot: false,
      body: `Chat ${chatIndex + 1} update #${seq}: synced queue metrics and reviewed rollout notes.${loremToken} Verified steady frame cadence across the workspace.`
    }
  }
  if (bucket < 16) {
    return {
      isBot: true,
      body: [
        `Code checkpoint #${seq}${loremToken}:`,
        '```ts',
        `export function computeWindowBudget_${seq}(rows: number): number {`,
        '  const overscan = Math.max(6, Math.ceil(rows * 0.02))',
        '  return Math.min(rows, 24 + overscan)',
        '}',
        '```'
      ].join('\n')
    }
  }
  if (bucket === 16) {
    return {
      isBot: true,
      body: [
        `Architecture flow #${seq}${loremToken}:`,
        '```mermaid',
        'graph LR',
        `  A[Page ${seq}] --> B[Window]`,
        '  B --> C[Mounted Rows]',
        '```'
      ].join('\n')
    }
  }
  if (bucket < 19) {
    return {
      isBot: false,
      body: [
        `Follow-up paragraph on item #${seq}${loremToken} confirming that anchor offsets stay stable during prepend.`,
        '',
        'Second paragraph summarizing verification checkpoints, cache eviction bounds, and focus behavior.'
      ].join('\n'),
      metadata: prevMessage
        ? {
            quote: {
              messageId: prevMessage.clientId,
              authorName: peerName,
              snippet: prevMessage.body.slice(0, 80),
              senderKind: prevMessage.senderKind ?? 'person'
            }
          }
        : undefined
    }
  }
  const attachment: ChatImageAttachment = {
    id: `img-${chatIndex}-${seq}`,
    kind: 'image',
    name: `snapshot-${chatIndex + 1}-${seq}.png`,
    mimeType: 'image/png',
    dataUrl: buildUniqueBenchPngDataUrl(chatIndex, seq),
    width: BENCH_IMAGE_DIMENSIONS.width,
    height: BENCH_IMAGE_DIMENSIONS.height,
    sizeBytes: BENCH_IMAGE_RAW_BYTES
  }
  return {
    isBot: false,
    body: `Attached capture #${seq}${loremToken} for visual regression review.`,
    metadata: { attachments: [attachment] }
  }
}

export function buildBenchDataset(messageCount: number, chatCount: number): BenchChatDataset[] {
  const baseContacts = fixtureContacts(Math.max(1, chatCount))
  const datasets: BenchChatDataset[] = []
  for (let chatIndex = 0; chatIndex < chatCount; chatIndex += 1) {
    const template = baseContacts[chatIndex % baseContacts.length]!
    const peerId = AccountIdSchema.parse(`acct_benchpeer${padHex(chatIndex + 1, 20)}`)
    const contact: ContactView = {
      ...template,
      id: peerId,
      name: `Bench Peer ${chatIndex + 1}`,
      handle: `@benchpeer${chatIndex + 1}`
    }
    const directConvId = ConversationIdSchema.parse(makeBenchUuid('0193b100', chatIndex, 1))
    const groupConvId = ConversationIdSchema.parse(makeBenchUuid('0193b200', chatIndex, 1))
    const directMessages: MessageView[] = []
    const groupMessages: MessageView[] = []
    const startMs = FIXTURE_NOW - messageCount * 60_000
    for (let seq = 1; seq <= messageCount; seq += 1) {
      const prevDirect = directMessages.at(-1) ?? null
      const built = buildMessageBody(chatIndex, seq, prevDirect, contact.name)
      const createdAt = new Date(startMs + seq * 60_000).toISOString()
      const isOwn = !built.isBot && seq % 2 === 0
      const senderId: AccountId = isOwn || built.isBot ? BENCH_ME_ID : peerId
      const directMsg: MessageView = {
        clientId: ClientMessageIdSchema.parse(makeBenchUuid('550e1000', chatIndex, seq)),
        serverId: ServerMessageIdSchema.parse(makeBenchUuid('0193c100', chatIndex, seq)),
        conversationId: directConvId,
        serverSeq: seq,
        senderId,
        senderKind: built.isBot ? 'bot' : 'person',
        senderBotId: built.isBot ? BENCH_BOT_ID : null,
        kind: built.isBot ? 'bot_reply' : 'text',
        body: built.body,
        ...(built.metadata ? { metadata: built.metadata } : {}),
        createdAt,
        state: 'read',
        failureReason: null
      }
      directMessages.push(directMsg)
      groupMessages.push({
        ...directMsg,
        clientId: ClientMessageIdSchema.parse(makeBenchUuid('550e2000', chatIndex, seq)),
        serverId: ServerMessageIdSchema.parse(makeBenchUuid('0193c200', chatIndex, seq)),
        conversationId: groupConvId
      })
    }
    const updatedAt = directMessages.at(-1)?.createdAt ?? new Date(FIXTURE_NOW).toISOString()
    const botMember = {
      kind: 'bot' as const,
      botId: BENCH_BOT_ID,
      ownerAccountId: BENCH_ME_ID,
      invitedByAccountId: BENCH_ME_ID,
      displayName: 'Bench Assistant',
      avatarDescriptor: {
        source: 'generated' as const,
        style: 'gaze-3d' as const,
        seed: 'bench-assistant',
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      },
      agentKind: 'claude',
      accessScope: 'participant_conversations' as const,
      mentionableBy: 'members' as const,
      speakingMode: 'conversation' as const,
      membershipState: 'active' as const,
      hostOnline: true,
      joinedAt: new Date(startMs).toISOString(),
      leftAt: null
    }
    const directConversation: DirectConversationView = {
      id: directConvId,
      peerAccountId: peerId,
      peerActive: true,
      botMembers: [botMember],
      latestSequence: messageCount,
      deliveredSequence: messageCount,
      readSequence: messageCount,
      peerDeliveredSequence: messageCount,
      peerReadSequence: messageCount,
      readOutboxSequence: messageCount,
      unreadCount: 0,
      lastMessage: directMessages.at(-1) ?? null,
      updatedAt
    }
    const groupConversation: GroupConversationView = {
      id: groupConvId,
      kind: 'group',
      title: `Bench Group ${chatIndex + 1}`,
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
          accountId: BENCH_ME_ID,
          displayName: 'You',
          avatarUrl: null,
          role: 'owner',
          membershipState: 'active',
          lastDeliveredSequence: messageCount,
          lastReadSequence: messageCount,
          joinedAt: new Date(startMs).toISOString(),
          leftAt: null
        },
        {
          kind: 'person',
          accountId: peerId,
          displayName: contact.name,
          avatarUrl: null,
          role: 'member',
          membershipState: 'active',
          lastDeliveredSequence: messageCount,
          lastReadSequence: messageCount,
          joinedAt: new Date(startMs).toISOString(),
          leftAt: null
        }
      ],
      botMembers: [botMember],
      latestSequence: messageCount,
      deliveredSequence: messageCount,
      readSequence: messageCount,
      unreadCount: 0,
      needsYouCount: 0,
      lastMessage: groupMessages.at(-1) ?? null,
      sidebarOrder: chatIndex,
      updatedAt
    }
    datasets.push({
      chatIndex,
      contact,
      directConversation,
      groupConversation,
      directMessages,
      groupMessages
    })
  }
  return datasets
}

export function countModelQueryMatches(messages: readonly MessageView[], query: string): number {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return 0
  }
  let count = 0
  for (const msg of messages) {
    const haystack = msg.body.toLowerCase()
    let pos = 0
    while (pos <= haystack.length - needle.length) {
      const found = haystack.indexOf(needle, pos)
      if (found === -1) {
        break
      }
      count += 1
      pos = found + needle.length
    }
  }
  return count
}
