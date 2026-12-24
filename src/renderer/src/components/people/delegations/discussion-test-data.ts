// One discussion between two people's bots in a group of three, for tests only.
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
import type { DiscussionView } from '../../../../../shared/conversations/discussion'
import { AccountIdSchema, type AccountId } from '../../../../../shared/conversations/people'

export const ALICE = AccountIdSchema.parse('acct_11111111111111111111111111111111')
export const BOB = AccountIdSchema.parse('acct_22222222222222222222222222222222')
export const CAROL = AccountIdSchema.parse('acct_33333333333333333333333333333333')
export const ALICE_BOT = BotIdSchema.parse('bot_alice')
export const BOB_BOT = BotIdSchema.parse('bot_bob')
export const CHAT = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
export const DISCUSSION = DelegationIdSchema.parse('0193a600-1122-7000-8abc-0011223344aa')
const THREAD = '0193a600-1122-7000-8abc-0011223344ab'
const at = (minute: number): string => `2026-12-08T00:${String(minute).padStart(2, '0')}:00Z`
const serverId = (index: number) =>
  ServerMessageIdSchema.parse(`0193a600-1122-7000-8abc-0011223345${String(index).padStart(2, '0')}`)

export function discussionView(overrides: Partial<DiscussionView> = {}): DiscussionView {
  return {
    threadId: THREAD,
    topic: 'Split the launch budget',
    phase: 'active',
    pauseReason: null,
    outcome: null,
    turnCount: 0,
    turnBudget: 6,
    maxTurns: 20,
    initiatorBotId: ALICE_BOT,
    inviteeBotId: BOB_BOT,
    nextSpeakerBotId: BOB_BOT,
    lastTurnMessageId: null,
    outcomeMessageId: null,
    expiresAt: at(59),
    version: 1,
    revision: 1,
    currentRound: 1,
    roundBudget: 3,
    maxRounds: 10,
    questionCounts: { open: 0, answered: 0, openForAccountIds: [] },
    finalDraft: null,
    takenOverAccountIds: [],
    awaitingPersonAccountId: null,
    closeReason: null,
    ...overrides
  }
}

export function discussionDelegation(
  discussion: Partial<DiscussionView> = {},
  overrides: Partial<DelegationView> = {}
): DelegationView {
  return {
    id: DISCUSSION,
    conversationId: CHAT,
    originMessageId: serverId(0),
    clientOperationId: '0193a600-1122-7000-8abc-0011223344ac',
    fromKind: 'bot',
    fromAccountId: ALICE,
    fromBotId: ALICE_BOT,
    toKind: 'bot',
    toAccountId: BOB,
    toBotId: BOB_BOT,
    passedFromBotId: null,
    purpose: 'question',
    subject: 'Split the launch budget',
    details: '',
    passToOwner: false,
    state: 'accepted',
    resumeTo: null,
    questionText: null,
    questionAskerKind: null,
    questionAskerId: null,
    resultText: null,
    resultAttachmentIds: [],
    declineReason: null,
    version: 1,
    createdAt: at(0),
    updatedAt: at(0),
    settledAt: null,
    discussion: discussionView(discussion),
    ...overrides
  }
}

export function chatMessage(
  index: number,
  body: string,
  overrides: Partial<MessageView> = {}
): MessageView {
  return {
    clientId: ClientMessageIdSchema.parse(
      `0193a600-1122-7000-8abc-0011223346${String(index).padStart(2, '0')}`
    ),
    serverId: serverId(index),
    serverSeq: index + 1,
    conversationId: CHAT,
    senderId: BOB,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    body,
    createdAt: at(index),
    state: 'delivered',
    failureReason: null,
    ...overrides
  }
}

/** The message that opened the discussion, drawn as its card. */
export const ORIGIN = chatMessage(0, 'Split the launch budget', {
  senderId: ALICE,
  senderKind: 'bot',
  senderBotId: ALICE_BOT,
  kind: 'delegation',
  metadata: { delegation_id: DISCUSSION, discussion_thread_id: THREAD }
})

export function turnMessage(turn: number, body = `Turn text ${turn}`): MessageView {
  const invitee = turn % 2 === 1
  return chatMessage(turn, body, {
    senderId: invitee ? BOB : ALICE,
    senderKind: 'bot',
    senderBotId: invitee ? BOB_BOT : ALICE_BOT,
    kind: 'bot_reply',
    metadata: {
      discussion_id: DISCUSSION,
      discussion_turn: turn,
      thread: { version: 1, id: THREAD }
    }
  })
}

const person = (
  accountId: AccountId,
  displayName: string,
  role: 'owner' | 'member'
): GroupConversationView['members'][number] => ({
  kind: 'person',
  accountId,
  displayName,
  avatarUrl: null,
  role,
  membershipState: 'active',
  lastDeliveredSequence: 1,
  lastReadSequence: 1,
  joinedAt: at(0),
  leftAt: null
})

const bot = (
  botId: typeof ALICE_BOT,
  ownerAccountId: AccountId,
  displayName: string
): GroupConversationView['botMembers'][number] => ({
  kind: 'bot',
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
  accessScope: 'participant_conversations',
  mentionableBy: 'members',
  speakingMode: 'when_mentioned',
  membershipState: 'active',
  hostOnline: true,
  joinedAt: at(0),
  leftAt: null
})

/** Carol owns the group and neither bot. */
export const GROUP: GroupConversationView = {
  id: CHAT,
  kind: 'group',
  title: 'Launch',
  groupAvatarAsset: null,
  origin: 'native',
  syncState: 'synced',
  folderWorkspaceId: null,
  speakingMode: 'when_mentioned',
  closedAt: null,
  closedByAccountId: null,
  members: [
    person(ALICE, 'Alice', 'member'),
    person(BOB, 'Bob', 'member'),
    person(CAROL, 'Carol', 'owner')
  ],
  botMembers: [bot(ALICE_BOT, ALICE, 'Finance'), bot(BOB_BOT, BOB, 'Marketing')],
  latestSequence: 1,
  deliveredSequence: 1,
  readSequence: 1,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: 0,
  updatedAt: at(0)
}
