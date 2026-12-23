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
import { cn } from '@/lib/class-names'
import { CHAT_BUBBLE_MEASURE_CLASS, chatBubbleShapeClass } from '../chat-bubble-shape'
import { renderPrivateHighlightedBody } from './PrivateModeTimelineParts'
import type { PrivateChatMessage } from './private-mode-types'

export function PrivateHumanMessageBubble({
  msg,
  isOwn,
  startsGroup,
  continuesGroup,
  voiceAttachment,
  forwarded,
  quote,
  forwardAvatarDirectory,
  mentionHints,
  onJumpToMessage
}: {
  msg: PrivateChatMessage
  isOwn: boolean
  startsGroup: boolean
  continuesGroup: boolean
  voiceAttachment: ChatVoiceAttachment | null
  forwarded: ParsedForwardedMessage | null
  quote: MessageQuoteReference | null
  forwardAvatarDirectory: ForwardedAvatarDirectory
  mentionHints: readonly MentionLabelHint[]
  onJumpToMessage?: (messageId: string) => void
}): React.JSX.Element {
  const shapeClass = chatBubbleShapeClass(isOwn ? 'own' : 'peer', { startsGroup, continuesGroup })
  const quoteHeader = quote ? (
    <MessageQuoteHeader quote={quote} onJumpToMessage={onJumpToMessage} />
  ) : undefined
  if (voiceAttachment) {
    return (
      <VoiceMessageBubble
        messageId={msg.messageId}
        voice={voiceAttachment}
        variant={isOwn ? 'own' : 'peer'}
        className={shapeClass}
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
      data-chat-bubble={isOwn ? 'own' : 'peer'}
      className={cn(
        'min-w-0 select-text px-3.5 py-2 text-sm leading-[1.45] whitespace-pre-wrap break-words',
        isOwn
          ? 'bg-chat-user-surface text-chat-foreground-strong'
          : 'bg-chat-peer-surface text-chat-foreground',
        CHAT_BUBBLE_MEASURE_CLASS,
        shapeClass
      )}
    >
      {quoteHeader}
      {renderPrivateHighlightedBody(msg.body, msg.mentions, mentionHints)}
    </div>
  )
}
