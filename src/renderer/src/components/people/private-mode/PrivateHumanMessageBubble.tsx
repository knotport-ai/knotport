// Human message bubble content for Private Mode (voice bubble, forwarded card, or text + quote).
import type { ChatVoiceAttachment } from '../../../../../shared/conversations/chat-attachments'
import { MessageQuoteHeader } from '../../conversations/message-actions/ConversationQuotePreviewBar'
import type { MessageQuoteReference } from '../../conversations/message-actions/message-quote-model'
import {
  ForwardedMessageCard,
  type ForwardedAvatarDirectory
} from '../../forward-message/ForwardedMessageCard'
import type { ParsedForwardedMessage } from '../../forward-message/forwarded-message-model'
import type { MentionLabelHint } from '../message-mention-segments'
import { VoiceMessageBubble } from '../../voice/VoiceMessageBubble'
import { renderPrivateHighlightedBody } from './PrivateModeTimelineParts'
import type { PrivateChatMessage } from './private-mode-types'

export function PrivateHumanMessageBubble({
  msg,
  isOwn,
  voiceAttachment,
  forwarded,
  quote,
  forwardAvatarDirectory,
  mentionHints,
  onJumpToMessage
}: {
  msg: PrivateChatMessage
  isOwn: boolean
  voiceAttachment: ChatVoiceAttachment | null
  forwarded: ParsedForwardedMessage | null
  quote: MessageQuoteReference | null
  forwardAvatarDirectory: ForwardedAvatarDirectory
  mentionHints: readonly MentionLabelHint[]
  onJumpToMessage?: (messageId: string) => void
}): React.JSX.Element {
  const quoteHeader = quote ? (
    <MessageQuoteHeader quote={quote} isOwn={isOwn} onJumpToMessage={onJumpToMessage} />
  ) : undefined
  if (voiceAttachment) {
    return (
      <VoiceMessageBubble
        messageId={msg.messageId}
        voice={voiceAttachment}
        variant={isOwn ? 'own' : 'peer'}
        header={quoteHeader}
      />
    )
  }
  if (forwarded) {
    return (
      <ForwardedMessageCard
        forwarded={forwarded}
        variant={isOwn ? 'standalone-own' : 'standalone-peer'}
        directory={forwardAvatarDirectory}
        renderNote={(note) => renderPrivateHighlightedBody(note, msg.mentions, mentionHints)}
      />
    )
  }
  return (
    <div
      className={
        isOwn
          ? 'min-w-0 max-w-full select-text rounded-2xl bg-chat-user-surface px-3.5 py-2 text-sm leading-[1.45] whitespace-pre-wrap break-words text-chat-foreground-strong'
          : 'min-w-0 max-w-full select-text rounded-2xl bg-muted/65 px-3.5 py-2 text-sm leading-[1.45] whitespace-pre-wrap break-words text-chat-foreground dark:bg-muted/40'
      }
    >
      {quoteHeader}
      {renderPrivateHighlightedBody(msg.body, msg.mentions, mentionHints)}
    </div>
  )
}
