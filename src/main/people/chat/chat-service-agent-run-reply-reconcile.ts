import {
  ServerMessageIdSchema,
  type ConversationId,
  type EndedAgentRunView,
  type MessageView
} from '../../../shared/conversations/chat-view'
import type { MessageSnapshot } from '../../../shared/conversations/chat-wire'

/**
 * Clears any provisional local `replyPublishFailed` projection once the server-committed
 * `bot_reply` lands via POST acknowledgement, realtime/HTTP sync, bootstrap, or history.
 */
export function reconcileDeliveredBotReplies(
  items: readonly (MessageView | MessageSnapshot)[],
  recordEndedRun: (
    conversationId: ConversationId,
    entry: EndedAgentRunView
  ) => ConversationId | null,
  endedRuns: Map<ConversationId, Map<string, EndedAgentRunView>>
): void {
  for (const item of items) {
    const isView = 'clientId' in item
    const serverId = isView ? item.serverId : item.id
    if (!serverId || item.kind !== 'bot_reply') {
      continue
    }
    const conversationId = isView ? item.conversationId : item.conversation_id
    const botId = isView ? item.senderBotId : item.sender_bot_id
    const runId = typeof item.metadata?.run_id === 'string' ? item.metadata.run_id : null
    const rawAnswers = item.metadata?.answers_message_id
    const parsed =
      typeof rawAnswers === 'string' ? ServerMessageIdSchema.safeParse(rawAnswers) : null
    const answersId = parsed?.success ? parsed.data : null
    if (runId && botId) {
      recordEndedRun(conversationId, {
        runId,
        botId,
        outcome: 'completed',
        replyMessageId: serverId,
        triggerMessageId: answersId
      })
      continue
    }
    const bucket = answersId ? endedRuns.get(conversationId) : undefined
    if (!bucket) {
      continue
    }
    for (const [id, entry] of bucket) {
      if (
        entry.triggerMessageId === answersId &&
        (!botId || entry.botId === botId) &&
        entry.replyPublishFailed
      ) {
        const { replyPublishFailed: _cleared, ...rest } = entry
        bucket.set(id, { ...rest, outcome: 'completed', replyMessageId: serverId })
      }
    }
  }
}
