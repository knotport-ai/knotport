import { quietBotResultText } from '../bot-quiet-result'

// Check the complete text before whitespace compaction or truncation strips the envelope.
const internal =
  /(?:[\u2500\u2501\u2014=-]{2,}\s*from:|structworker_|worker_done|\[payload\s*:|\bitem-mail\b|\bverdictPath\b|\((?:escalation|status)\)|knotport:items|\bNO_REPLY\b)/i

export function visibleBotText(text: string): string {
  const words = quietBotResultText(text)
  return internal.test(words) ? '' : words
}

/** Use structured sender data first. Old journals can also contain flattened mail without a sender. */
export function isInternalJournalMessage(
  body: {
    role?: unknown
    from?: unknown
    agentStart?: unknown
    orchestration?: unknown
  },
  text: string
): boolean {
  if (body.role !== 'user' && body.role !== 'assistant') {
    return false
  }
  return (
    body.agentStart === true ||
    body.orchestration !== undefined ||
    body.from !== undefined ||
    (internal.test(text) && !visibleBotText(text))
  )
}
