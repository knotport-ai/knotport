// Server messages pushed with change events, kept per conversation so open transcripts render them in
// the same frame, and folded into cached history pages.
import type {
  ClientMessageId,
  ConversationId,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { createChatClientCache } from './chat-client-cache'

const MAX_PUSHED_MESSAGES_PER_CONVERSATION = 40

type HistoryCaches = Pick<
  ReturnType<typeof createChatClientCache>,
  'historyCache' | 'groupHistoryCache'
>

type Bucket = { byClientId: Map<ClientMessageId, MessageView>; list: MessageView[] }

function foldIntoPage<P extends { messages: readonly MessageView[] }>(
  page: P,
  msg: MessageView
): P {
  // A tombstone takes the message out; anything else replaces it or joins the end.
  if (msg.deletedAt) {
    return { ...page, messages: page.messages.filter((m) => m.clientId !== msg.clientId) }
  }
  const previous = page.messages.find((m) => m.clientId === msg.clientId)
  if (previous?.version && (msg.version ?? 0) <= previous.version) {
    return page
  }
  const messages = previous
    ? page.messages.map((m) => (m.clientId === msg.clientId ? msg : m))
    : [...page.messages, msg]
  return { ...page, messages }
}

export function createPushedMessages(cache: HistoryCaches) {
  const byConv = new Map<ConversationId, Bucket>()
  const record = (messages: readonly MessageView[] | undefined): void => {
    for (const msg of messages ?? []) {
      const bucket = byConv.get(msg.conversationId) ?? { byClientId: new Map(), list: [] }
      const previous = bucket.byClientId.get(msg.clientId)
      if (!msg.deletedAt && previous?.version && (msg.version ?? 0) <= previous.version) {
        continue
      }
      byConv.set(msg.conversationId, bucket)
      if (msg.deletedAt) {
        bucket.byClientId.delete(msg.clientId)
      } else {
        bucket.byClientId.set(msg.clientId, msg)
      }
      while (bucket.byClientId.size > MAX_PUSHED_MESSAGES_PER_CONVERSATION) {
        const oldestKey = bucket.byClientId.keys().next().value
        if (oldestKey === undefined) {
          break
        }
        bucket.byClientId.delete(oldestKey)
      }
      bucket.list = [...bucket.byClientId.values()]
      const cachedDirect = cache.historyCache.get(msg.conversationId)
      if (cachedDirect) {
        cache.historyCache.set(msg.conversationId, foldIntoPage(cachedDirect, msg))
      }
      const cachedGroup = cache.groupHistoryCache.get(msg.conversationId)
      if (cachedGroup) {
        cache.groupHistoryCache.set(msg.conversationId, foldIntoPage(cachedGroup, msg))
      }
    }
  }
  return { byConv, record }
}
