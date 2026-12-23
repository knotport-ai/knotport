import {
  BOT_QUIET_MARKER,
  quietBotResultText,
  resolveDeliverableBotReply
} from '../bot-quiet-result'

// Check the complete text before whitespace compaction or truncation strips the envelope.
const internal =
  /(?:[\u2500\u2501\u2014=-]{2,}\s*from:|structworker_|worker_done|\[payload\s*:|\bitem-mail\b|\bverdictPath\b|\((?:escalation|status)\)|knotport:items|\bNO_REPLY\b)/i

// The banner that opens flattened mail, below the batch line a group of messages starts with.
const mailBanner =
  /^\s*(?:(?:\[Knotport:[^\n]*\]|-{3} Orchestration Messages[^\n]*)\s*)?[\u2500\u2501\u2014=-]{2,}[ \t]*from:([^\n]*)/i
const mailBannerEnd = /\([a-z_]+\)[ \t]*[\u2500\u2501\u2014=-]{2,}\s*$/i
const mailField = /^(?:Subject: |\[Payload: )/m

/** A whole flattened mail: it opens with a sender banner and has the rest of the envelope. */
function isMailEnvelope(text: string): boolean {
  const banner = mailBanner.exec(text)
  return banner !== null && (mailBannerEnd.test(banner[1]!) || mailField.test(text))
}

/** A bot's own reply may discuss workers, mail and statuses. Only a whole mail envelope is
 *  internal; otherwise just the quiet marker is removed. */
export function visibleBotReplyText(text: string): string {
  if (isMailEnvelope(text)) {
    return ''
  }
  return text.includes(BOT_QUIET_MARKER) ? (resolveDeliverableBotReply(text) ?? '') : text
}

/** For words that may be flattened mail: prompts, titles and rows without a known author. */
export function visibleBotText(text: string): string {
  const words = quietBotResultText(text)
  return internal.test(words) ? '' : words
}

/** Use structured sender data first. Old journals can also contain flattened mail without a sender,
 *  stored as a user row, so only that role is matched by its words. */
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
    (body.role === 'assistant'
      ? text.trim() !== '' && !visibleBotReplyText(text)
      : internal.test(text) && !visibleBotText(text))
  )
}
