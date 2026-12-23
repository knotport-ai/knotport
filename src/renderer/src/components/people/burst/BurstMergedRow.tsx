import { cn } from '@/lib/class-names'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import { MESSAGE_ROW_HIGHLIGHT_BASE_CLASS } from '../../conversations/message-actions/message-highlight-style'
import { chatBubbleShapeClass } from '../chat-bubble-shape'
import { ChatTextBubble } from '../ChatTextBubble'
import { MessageTextWithMeta, renderHighlightedMessageBody } from '../ContactChatMessageMeta'
import {
  CHAT_MESSAGE_AVATAR_SLOT_CLASS,
  CHAT_MESSAGE_COLUMN_CLASS,
  CHAT_MESSAGE_HEADER_CLASS,
  CHAT_MESSAGE_ROW_CLASS,
  CHAT_MESSAGE_SENDER_NAME_CLASS
} from '../ContactChatMessageRow'
import type { MentionLabelHint } from '../message-mention-segments'
import type { ContactView } from '../people-view-model'
import { PersonAvatar } from '../PersonAvatar'

/** Every message of a burst in one bubble. Each keeps its own id, so find, jumps and the context
 *  menu still land on the message itself. */
export function BurstMergedRow({
  parts,
  isOwn,
  showHeader,
  continuesGroup,
  person,
  mentionHints,
  latest,
  lifted
}: {
  parts: readonly MessageView[]
  isOwn: boolean
  showHeader: boolean
  continuesGroup: boolean
  person: Pick<ContactView, 'name' | 'face'>
  mentionHints: readonly MentionLabelHint[]
  latest: boolean
  /** Laid over the separate bubbles while one turns into the other. */
  lifted: boolean
}): React.JSX.Element {
  const { face } = person
  const side = isOwn ? 'own' : 'peer'
  const bubble = (
    <ChatTextBubble
      side={side}
      shape={cn(
        chatBubbleShapeClass(side, { startsGroup: showHeader, continuesGroup }),
        'cursor-pointer'
      )}
    >
      <MessageTextWithMeta message={parts.at(-1)!} isOwn={isOwn}>
        {parts.map((part, index) => (
          <span key={part.clientId}>
            {index > 0 ? ' ' : null}
            <span
              data-burst-part=""
              data-contact-message={part.clientId}
              data-native-chat-message-id={part.clientId}
              data-native-chat-message-author={isOwn ? 'user' : 'peer'}
              data-native-chat-reply-unavailable=""
            >
              {renderHighlightedMessageBody(part.body.trim(), part.mentions, mentionHints)}
            </span>
          </span>
        ))}
      </MessageTextWithMeta>
    </ChatTextBubble>
  )
  const sender = {
    'data-burst-merged': '',
    'data-message-author': isOwn ? 'me' : 'peer',
    'data-message-transcript-tail': latest ? '' : undefined,
    'data-native-chat-sender-kind': 'person',
    'data-native-chat-sender-id': parts[0]!.senderId
  }
  const position = cn(MESSAGE_ROW_HIGHLIGHT_BASE_CLASS, lifted && 'absolute inset-x-0 top-0')
  if (isOwn) {
    return (
      <div {...sender} className={cn('flex flex-col items-end', position)}>
        <div className="flex max-w-[88%] min-w-0 justify-end">{bubble}</div>
      </div>
    )
  }
  return (
    <div
      {...sender}
      data-native-chat-sender-name={person.name}
      data-native-chat-sender-avatar-seed={face.kind === 'generated' ? face.seed : undefined}
      data-native-chat-sender-avatar-url={
        face.kind === 'picture' && face.src.length <= 24_000 ? face.src : undefined
      }
      className={cn(CHAT_MESSAGE_ROW_CLASS, position)}
    >
      <div data-message-sender-avatar="" className={CHAT_MESSAGE_AVATAR_SLOT_CLASS}>
        {showHeader ? (
          <PersonAvatar face={face} name={person.name} className="size-6 text-2xs" />
        ) : null}
      </div>
      <div className={CHAT_MESSAGE_COLUMN_CLASS}>
        <div className="flex max-w-[88%] min-w-0 flex-col items-start">
          {showHeader ? (
            <div
              data-message-sender-header=""
              className={cn(CHAT_MESSAGE_HEADER_CLASS, 'max-w-full pr-16')}
            >
              <span className={CHAT_MESSAGE_SENDER_NAME_CLASS}>{person.name}</span>
            </div>
          ) : null}
          {bubble}
        </div>
      </div>
    </div>
  )
}
