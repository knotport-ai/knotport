import type { BotDirectoryView } from '../../../../shared/conversations/bot-host-wire'
import type {
  BotId,
  BotMentionableByView,
  ClientMessageId,
  DirectConversationView,
  MessageMentionView,
  MessageView
} from '../../../../shared/conversations/chat-view'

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
  previewEnrollment?: BotDirectoryView['previewEnrollment']
  loadingInitial: boolean
  loadingEarlier: boolean
  hasMore: boolean
  error: string | null
  send: (
    text: string,
    mentions?: readonly MessageMentionView[],
    metadata?: Record<string, unknown>
  ) => Promise<boolean>
  inviteOwnBot: (botId: BotId, mentionableBy: BotMentionableByView) => Promise<boolean>
  retry: (clientId: ClientMessageId) => void
  discard: (clientId: ClientMessageId) => void
  loadEarlier: () => void
}
