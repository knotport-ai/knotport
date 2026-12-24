// Reads one discussion's turns out of the shared conversation for the bot about to speak.
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import {
  BotIdSchema,
  type BotId,
  type ConversationId,
  type MessageView
} from '../../../shared/conversations/chat-view'
import { DISCUSSION_TRANSCRIPT_MAX_TURNS } from '../../../shared/conversations/discussion'
import {
  extractDiscussionId,
  extractDiscussionTurn
} from '../../../shared/conversations/message-thread'
import type { AccountId } from '../../../shared/conversations/people'
import type { ChatService } from '../../people/chat/chat-service'
import type { DiscussionTranscript, DiscussionTranscriptTurn } from './discussion-ports'

const PAGE_SIZE = 50
/** People may write a lot around a discussion; past this the oldest turns are left out. */
const MAX_PAGES = 10

export async function readDiscussionTranscript(args: {
  chat: ChatService
  claimed: ClaimedAgentRunSnapshot
  resolveBotName: (conversationId: ConversationId, botId: BotId) => string | null
  resolveAccountName?: (accountId: AccountId) => string | null
}): Promise<DiscussionTranscript> {
  const { chat, claimed } = args
  const { conversation_id: conversationId, frozen_identity: identity } = claimed
  const { discussion: turn, discussion_report: report } = identity
  const discussion = turn ?? report
  if (!discussion) {
    throw new Error('Not a discussion run.')
  }
  // A turn reads what came before it; a report reads every turn there was.
  const lastTurn = turn
    ? turn.turn_index - 1
    : (report?.turn_count ?? DISCUSSION_TRANSCRIPT_MAX_TURNS)
  const snapshot = chat.snapshot()
  const group =
    snapshot.status === 'ready' ? snapshot.groups?.find(({ id }) => id === conversationId) : null
  const peerBotId = discussion.peer_bot_id ?? identity.from_bot_id ?? null
  const originId = discussion.origin_message_id ?? null
  const turns = new Map<number, DiscussionTranscriptTurn>()
  let origin: MessageView | undefined
  let beforeSequence: number | null = null

  // Only the pair's and their owners' own messages are turns, whatever another message's metadata says.
  const collect = (message: MessageView): void => {
    if (originId !== null && message.serverId === originId) {
      origin = message
      return
    }
    const index = extractDiscussionTurn(message.metadata)
    if (
      index === null ||
      index > lastTurn ||
      message.deletedAt ||
      extractDiscussionId(message.metadata) !== discussion.delegation_id
    ) {
      return
    }
    // An owner who took over writes their own side's turns.
    const person = message.metadata?.discussion_speaker === 'person'
    const own = person
      ? message.senderId === identity.owner_account_id
      : message.senderBotId === claimed.bot_id
    const peer = person
      ? message.senderId === identity.requester_account_id
      : message.senderBotId === peerBotId
    if (
      (person ? message.senderKind !== 'person' : message.senderKind !== 'bot') ||
      !(own || peer)
    ) {
      return
    }
    turns.set(index, { index, own, text: message.body })
  }

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const options = { limit: PAGE_SIZE, ...(beforeSequence !== null ? { beforeSequence } : {}) }
    const read = group
      ? await chat.groups.groupHistory(conversationId, options)
      : await chat.history(conversationId, options)
    if (!read.ok) {
      throw new Error("Couldn't read the discussion.")
    }
    read.value.messages.forEach(collect)
    beforeSequence = read.value.nextBeforeSequence
    if (origin || !read.value.hasMore || beforeSequence === null) {
      break
    }
  }

  const accountName = (accountId: AccountId | undefined): string | null =>
    accountId
      ? (group?.members.find((member) => member.accountId === accountId)?.displayName ??
        args.resolveAccountName?.(accountId) ??
        null)
      : null
  const parsedPeer = BotIdSchema.safeParse(peerBotId)
  return {
    opening: origin?.body.trim() || discussion.topic?.trim() || 'Discussion',
    turns: [...turns.values()]
      .sort((left, right) => left.index - right.index)
      .slice(-DISCUSSION_TRANSCRIPT_MAX_TURNS),
    botName: args.resolveBotName(conversationId, claimed.bot_id) ?? 'Bot',
    ownerName: accountName(identity.owner_account_id),
    peerBotName:
      (parsedPeer.success ? args.resolveBotName(conversationId, parsedPeer.data) : null) ??
      turn?.peer_bot_name?.trim() ??
      'the other bot',
    peerOwnerName:
      identity.requester_display_name.trim() ||
      accountName(identity.requester_account_id) ||
      'the other person'
  }
}
