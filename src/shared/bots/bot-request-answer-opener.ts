// A request card that folds the reply mail into itself is the only place that answer shows. A card read
// here while it waited opens when the answer lands; one already answered when first read here stays
// folded, so a chat opened later never unfolds all its cards at once. The reader's choice wins.
import type { BotRequestCardReading } from './bot-request-card'

type AnswerReading = Pick<BotRequestCardReading, 'answer'> & { mailIds?: readonly string[] }

/** One per window or app: takes each reading of a sent request, and says whether its card opens. */
export function botRequestAnswerOpener(): (messageId: string, reading: AnswerReading) => boolean {
  const waiting = new Set<string>()
  const opened = new Set<string>()
  return (messageId, { answer, mailIds }) => {
    if (!answer) {
      waiting.add(messageId)
    } else if (waiting.delete(messageId) && (mailIds?.length ?? 0) > 0) {
      opened.add(messageId)
    }
    return opened.has(messageId)
  }
}
