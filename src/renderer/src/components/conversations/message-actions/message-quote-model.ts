// Structured quote/reply and thread metadata helpers persisted on MessageView.metadata.
import { formatPlainTextPreview } from '../../../../../shared/text/markdown-preview'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import { extractMessageThread } from '../../../../../shared/conversations/message-thread'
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

// Rows and height estimates are cached by message identity, so an unchanged quote keeps its view.
const quotedViews = new WeakMap<MessageView, { quoteKey: string; view: MessageView }>()

function needsReplyQuote(message: MessageView): boolean {
  // A bot's reply target is the message that asked for it, which is not a quote.
  return (
    Boolean(message.replyToMessageId) &&
    message.senderKind !== 'bot' &&
    (message.kind ?? 'text') === 'text' &&
    extractMessageQuote(message.metadata) === null
  )
}

/** Fills in `metadata.quote` for messages that only carry `replyToMessageId`, when the target is loaded. */
export function withReplyQuotes(
  shown: readonly MessageView[],
  messages: readonly MessageView[],
  quoteOf: (target: MessageView) => MessageQuoteReference
): readonly MessageView[] {
  if (!shown.some(needsReplyQuote)) {
    return shown
  }
  const byId = new Map<string, MessageView>()
  for (const message of messages) {
    byId.set(message.clientId, message)
    if (message.serverId) {
      byId.set(message.serverId, message)
    }
  }
  return shown.map((message) => {
    const target =
      needsReplyQuote(message) && message.replyToMessageId
        ? byId.get(message.replyToMessageId)
        : undefined
    if (!target || target === message) {
      return message
    }
    // Mobile points every discussion message at the anchor, which the discussion already shows on top.
    const anchorId = extractMessageThread(message.metadata)?.anchorMessageId
    if (anchorId && byId.get(anchorId) === target) {
      return message
    }
    const metadata = buildQuotedMessageMetadata(quoteOf(target), message.metadata)
    if (!extractMessageQuote(metadata)) {
      return message
    }
    const quoteKey = JSON.stringify(metadata.quote)
    const cached = quotedViews.get(message)
    if (cached?.quoteKey === quoteKey) {
      return cached.view
    }
    const view = { ...message, metadata }
    quotedViews.set(message, { quoteKey, view })
    return view
  })
}
