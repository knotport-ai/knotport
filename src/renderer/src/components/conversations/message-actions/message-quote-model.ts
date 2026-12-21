// Structured quote/reply and thread metadata helpers persisted on MessageView.metadata.
import { formatPlainTextPreview } from '../../../../../shared/text/markdown-preview'
export {
  buildThreadMessageMetadata,
  extractMessageThread,
  extractMessageThreadId,
  filterAgentRunsForThread,
  resolveAgentRunThreadId,
  type MessageThreadReference
} from '../../../../../shared/conversations/message-thread'

export type MessageQuoteReference = {
  messageId: string
  authorName: string
  snippet: string
  senderKind?: 'person' | 'bot'
}

const MAX_QUOTE_SNIPPET_CHARS = 240

function trimOrNull(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function truncateQuoteSnippet(raw: string): string {
  return formatPlainTextPreview(raw, { maxLength: MAX_QUOTE_SNIPPET_CHARS })
}

export function buildQuotedMessageMetadata(
  quote: MessageQuoteReference,
  base?: Record<string, unknown>
): Record<string, unknown> {
  return {
    ...base,
    reply_to_message_id: quote.messageId,
    quote: {
      version: 1,
      message_id: quote.messageId,
      author_name: quote.authorName.trim(),
      // A file name can read as pure Markdown; keep it raw then, since a blank snippet drops the quote.
      snippet: truncateQuoteSnippet(quote.snippet) || quote.snippet.trim(),
      ...(quote.senderKind ? { sender_kind: quote.senderKind } : {})
    }
  }
}

export function extractMessageQuote(
  metadata?: Record<string, unknown> | null
): MessageQuoteReference | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return null
  }
  const rawQuote = metadata.quote
  if (!rawQuote || typeof rawQuote !== 'object' || Array.isArray(rawQuote)) {
    return null
  }
  const record = rawQuote as Record<string, unknown>
  const messageId = trimOrNull(record.message_id ?? record.messageId)
  const rawSnippet = trimOrNull(record.snippet)
  const snippet = rawSnippet ? formatPlainTextPreview(rawSnippet) || rawSnippet : null
  if (!messageId || !snippet) {
    return null
  }
  const authorName = trimOrNull(record.author_name ?? record.authorName) ?? ''
  const senderKind =
    record.sender_kind === 'bot' || record.sender_kind === 'person'
      ? record.sender_kind
      : record.senderKind === 'bot' || record.senderKind === 'person'
        ? record.senderKind
        : undefined
  return {
    messageId,
    authorName,
    snippet,
    ...(senderKind ? { senderKind } : {})
  }
}
