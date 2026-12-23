// Which transcript messages read as one run of bubbles from the same author.
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import { extractDiscussionThreadId } from '../../../../../shared/conversations/message-thread'
import { chatCalendarDayKey } from '../../../components/people/chat-date-divider'

const GROUP_WINDOW_MS = 3 * 60_000

type IsSystemMessage = (message: MessageView) => boolean

/** A discussion's card names no sender and draws no bubble, so it never joins a run. */
function drawsBubble(message: MessageView, isSystemMessage: IsSystemMessage): boolean {
  return !isSystemMessage(message) && extractDiscussionThreadId(message.metadata) === null
}

/** True when `message` needs its own name line: another author, another day, or a long pause. */
export function startsMessageGroup(
  prev: MessageView | null | undefined,
  message: MessageView,
  isSystemMessage: IsSystemMessage
): boolean {
  if (!prev || !drawsBubble(prev, isSystemMessage) || prev.senderKind !== message.senderKind) {
    return true
  }
  const sameAuthor =
    message.senderKind === 'bot'
      ? prev.senderBotId === message.senderBotId
      : prev.senderId === message.senderId
  const elapsed = Date.parse(message.createdAt) - Date.parse(prev.createdAt)
  return (
    !sameAuthor ||
    !(elapsed < GROUP_WINDOW_MS) ||
    chatCalendarDayKey(prev.createdAt) !== chatCalendarDayKey(message.createdAt)
  )
}

/** True when the next message's bubble belongs to the same run as this one. */
export function continuesMessageGroup(
  message: MessageView,
  next: MessageView | null | undefined,
  isSystemMessage: IsSystemMessage
): boolean {
  return (
    next !== null &&
    next !== undefined &&
    drawsBubble(next, isSystemMessage) &&
    !startsMessageGroup(message, next, isSystemMessage)
  )
}
