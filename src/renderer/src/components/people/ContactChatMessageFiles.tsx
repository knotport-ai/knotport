import type { MessageView } from '../../../../shared/conversations/chat-view'
import {
  ChatMessageDocuments,
  messageHasDocuments
} from '../conversations/files/ChatDocumentAttachments'
import { CHAT_BUBBLE_FILES_INSET_CLASS } from './chat-bubble-shape'

/** A row's files. Sent with words they belong inside the bubble; on their own they are the message. */
export function contactChatMessageFiles({
  message,
  isOwn,
  inBubble,
  disabled,
  onRetry
}: {
  message: MessageView
  isOwn: boolean
  inBubble: boolean
  disabled: boolean
  onRetry: () => void
}): React.JSX.Element | null {
  return messageHasDocuments(message) ? (
    <ChatMessageDocuments
      message={message}
      layout={inBubble ? 'embedded' : 'standalone'}
      tone={inBubble ? 'bubble' : isOwn ? 'own' : 'peer'}
      disabled={disabled}
      onRetry={onRetry}
      className={inBubble ? CHAT_BUBBLE_FILES_INSET_CLASS : undefined}
    />
  ) : null
}
