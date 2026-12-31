// A request card that folds the reply mail into itself is the only place that answer shows. A card read
// here while it waited opens when the answer lands, and again when a result follows an acceptance; one
// already answered when first read here stays folded, so a chat opened later never unfolds all its cards
// at once. The reader's choice wins.
import { botRequestReplyOf, type BotRequestCardReading } from './bot-request-card'

type AnswerReading = Pick<BotRequestCardReading, 'answer' | 'answerId'> & {
  mailIds?: readonly string[]
}

/** One per window or app: takes each reading of a sent request, and says whether its card opens. */
export function botRequestAnswerOpener(): (messageId: string, reading: AnswerReading) => boolean {
  /** The reply each request was last read with; null while it waits. */
  const replies = new Map<string, string | null>()
  const opened = new Set<string>()
  return (messageId, reading) => {
    const reply = botRequestReplyOf(reading)
    const before = replies.get(messageId)
    if (reply === null) {
      replies.set(messageId, before ?? null)
    } else if (reply !== before) {
      replies.set(messageId, reply)
      if (before !== undefined && (reading.mailIds?.length ?? 0) > 0) {
        opened.add(messageId)
      }
    }
    return opened.has(messageId)
  }
}
