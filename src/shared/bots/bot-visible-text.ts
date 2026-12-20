import { quietBotResultText } from '../bot-quiet-result'

// Check the complete text before whitespace compaction or truncation strips the envelope.
const internal =
  /(?:[─━—=-]{2,}\s*from:|structworker_|worker_done|\[payload\s*:|\bitem-mail\b|\bverdictPath\b|\((?:escalation|status)\)|knotport:items|\bNO_REPLY\b)/i

export function visibleBotText(text: string): string {
  const words = quietBotResultText(text)
  return internal.test(words) ? '' : words
}
