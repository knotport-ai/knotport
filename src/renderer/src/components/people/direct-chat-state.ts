import type { ConversationSend } from '../conversations/use-conversation-outgoing'
import { useEffect } from 'react'
import { isKnotportWindowForegroundFocused } from '@/attention/knotport-window-foreground-focus'
import type { ChatApi } from '../../../../preload/api/chat/chat-api'
import type { BotDirectoryView } from '../../../../shared/conversations/bot-host-wire'
import type {
  BotId,
  BotMentionableByView,
  ClientMessageId,
  ConversationId,
  DirectConversationView,
  MessageView,
  RetryUnsentMessage
} from '../../../../shared/conversations/chat-view'

export function mergeOlderMessagesBySeq(
  prev: ReadonlyMap<number, MessageView>,
  messages: readonly MessageView[]
): ReadonlyMap<number, MessageView> {
  const next = new Map(prev)
  for (const msg of messages) {
    if (msg.serverSeq !== null) {
      next.set(msg.serverSeq, msg)
    }
  }
  return next
}

export function useConversationReadCursor(
  api: ChatApi | null,
  conversationId: ConversationId | null,
  visibleAndFocused: boolean,
  conversation: Pick<
    DirectConversationView,
    'unreadCount' | 'latestSequence' | 'readSequence'
  > | null
): void {
  const unreadCount = conversation?.unreadCount ?? 0
  const latestSequence = conversation?.latestSequence ?? 0
  const readSequence = conversation?.readSequence ?? 0
  useEffect(() => {
    if (
      !api ||
      !conversationId ||
      !visibleAndFocused ||
      // Counts past the end of what was read too: "mark as unread" has nothing newer to read.
      unreadCount <= 0
    ) {
      return
    }
    const timer = setTimeout(() => {
      if (isKnotportWindowForegroundFocused()) {
        void api.markRead({ conversationId, sequence: latestSequence }).catch(() => undefined)
      }
    }, 120)
    return () => clearTimeout(timer)
  }, [api, conversationId, visibleAndFocused, unreadCount, latestSequence, readSequence])
}

export type DirectChatState = {
  conversation: DirectConversationView | null
  messages: readonly MessageView[]
  reachable: boolean
  registeredLocalBotIds: readonly BotId[]
  botDirectorySync: BotDirectoryView['syncState']
  botDirectoryFailure: BotDirectoryView['failure']
  botDirectoryRetryAt: BotDirectoryView['retryAt']
  refreshBotDirectory: (manual: boolean) => Promise<boolean>
  botDirectoryOff: boolean
  botDirectoryBlock: BotDirectoryView['blockedBy']
  botDirectoryRefusedBots?: BotDirectoryView['refusedBots']
  botDirectoryKeyReplaceable?: BotDirectoryView['signingKeyReplaceable']
  previewEnrollment?: BotDirectoryView['previewEnrollment']
  loadingInitial: boolean
  loadingEarlier: boolean
  hasMore: boolean
  error: string | null
  send: ConversationSend
  inviteOwnBot: (botId: BotId, mentionableBy: BotMentionableByView) => Promise<boolean>
  retry: RetryUnsentMessage
  discard: (clientId: ClientMessageId) => void
  loadEarlier: () => void
  hasOlderLoaded?: boolean
  trimOlderHistory?: () => void
}
