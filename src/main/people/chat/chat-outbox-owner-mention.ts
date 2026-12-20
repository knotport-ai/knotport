import type { Bot } from '../../../shared/bot-types'
import type { BotId, MessageMentionView } from '../../../shared/conversations/chat-view'
import type { MessageSnapshot } from '../../../shared/conversations/chat-wire'
import {
  isTerminalChatSendStatus,
  messageFailureReasonOf
} from '../../../shared/conversations/chat-error-wire'
import type { AccountId } from '../../../shared/conversations/people'
import { isLocalOwnerMentionBot } from '../../bots/shared-groups/local-owner-mention-bot'
import { ChatRequestError } from './chat-http-request'
import type { ChatStoreSession } from './chat-store-ops'
import type { StoredOutboxRow } from './chat-store-schema'

export type LocalOwnerMentionPorts = {
  accountId: AccountId
  listBots: () => readonly Bot[]
}

function localOwnerBotFilter(
  session: LocalOwnerMentionPorts,
  store: ChatStoreSession,
  conversationId: StoredOutboxRow['convId']
): (botId: BotId) => boolean {
  const conversation =
    store.getConversationView(conversationId) ?? store.getGroupView(conversationId)
  const bots = session.listBots()
  return (botId) =>
    Boolean(
      conversation &&
      isLocalOwnerMentionBot(botId, session.accountId, bots, conversation.botMembers ?? [])
    )
}

function isLocalOwnerBotDeliveryRefusal(error: unknown): boolean {
  if (!(error instanceof ChatRequestError) || !isTerminalChatSendStatus(error.statusCode)) {
    return false
  }
  const reason = messageFailureReasonOf(error.statusCode, error.errorCode ?? null)
  return (
    reason === 'bot-unavailable' ||
    reason === 'bot-host-unavailable' ||
    reason === 'bot-not-registered' ||
    reason === 'bot-not-in-group'
  )
}

export async function sendWithLocalOwnerFallback(args: {
  head: StoredOutboxRow
  store: ChatStoreSession
  owner?: LocalOwnerMentionPorts
  isCurrent: () => boolean
  post: (mentions: readonly MessageMentionView[]) => Promise<MessageSnapshot>
}): Promise<MessageSnapshot | null> {
  const { head, store, owner, isCurrent, post } = args
  try {
    return await post(head.mentions)
  } catch (error) {
    if (!owner || !isCurrent() || !isLocalOwnerBotDeliveryRefusal(error)) {
      throw error
    }
    const local = localOwnerBotFilter(owner, store, head.convId)
    if (head.kind === 'bot_reply') {
      if (
        head.metadata.offline_own_bot_reply === true &&
        head.senderBotId &&
        local(head.senderBotId)
      ) {
        await store.keepOutboxBotReplyLocally(head.clientId)
        return null
      }
      throw error
    }
    const remaining = head.mentions.filter(
      (mention) => mention.kind !== 'bot' || !local(mention.botId)
    )
    if (remaining.length === head.mentions.length) {
      throw error
    }
    // The server rejected the original payload. Persist the new one before POST so an
    // ambiguous network failure retries the same payload with the same idempotency key.
    if (!(await store.markOutboxSending(head.clientId, remaining)) || !isCurrent()) {
      throw error
    }
    head.mentions = remaining
    return post(remaining)
  }
}
