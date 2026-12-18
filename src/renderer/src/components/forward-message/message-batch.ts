import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import { CHAT_MAX_BODY_BYTES } from '../../../../shared/conversations/chat-wire'
import { formatForwardedMessageText } from './forward-message-format'
import { buildForwardedMessageMetadata } from './forwarded-message-model'

export type BatchMessage = {
  id: string
  authorName: string
  body: string
  timestamp?: number | null
  attachments?: number
  encrypted?: boolean
  selectable?: boolean
  senderKind?: 'person' | 'bot'
}

export type MessageBatch = { source: string; messages: readonly BatchMessage[] }
export type BatchAction = 'forward' | 'handoff'
export const MAX_MESSAGES = 50
export const MAX_TARGETS = 5

export function messageSelectionFields(message: MessageView) {
  const attachments = message.metadata?.attachments
  return {
    timestamp: Date.parse(message.createdAt),
    attachments: Array.isArray(attachments) ? attachments.length : 0,
    encrypted: message.metadata?.body_format === 'e2e-v1' || message.metadata?.encrypted === true,
    selectable: Boolean(
      !message.deletedAt &&
      message.senderKind !== 'system' &&
      message.kind !== 'event' &&
      message.kind !== 'bot_invite_request' &&
      message.kind !== 'delegation' &&
      message.body.trim() &&
      (message.state === 'sent' || message.state === 'delivered' || message.state === 'read')
    )
  }
}

export function toggleRange(
  messages: readonly BatchMessage[],
  current: ReadonlySet<string>,
  id: string,
  anchor?: string | null
) {
  const ordered = messages.filter((item) => item.selectable !== false)
  const index = ordered.findIndex((item) => item.id === id)
  if (index === -1) {
    return current
  }
  const start = ordered.findIndex((item) => item.id === anchor)
  const next = new Set(current)
  if (start !== -1) {
    for (const item of ordered.slice(Math.min(start, index), Math.max(start, index) + 1)) {
      next.add(item.id)
    }
  } else if (!next.delete(id)) {
    next.add(id)
  }
  return next.size > MAX_MESSAGES ? null : next
}

const timeOptions = { dateStyle: 'short', timeStyle: 'short' } satisfies Intl.DateTimeFormatOptions
export function messageTime(timestamp?: number | null): string {
  return timestamp != null && Number.isFinite(timestamp)
    ? uiDateTimeFormat(timeOptions).format(timestamp)
    : ''
}

export function transcript(messages: readonly BatchMessage[]): string {
  return messages
    .map(
      (m) => `${[messageTime(m.timestamp), m.authorName].filter(Boolean).join(' · ')}: ${m.body}`
    )
    .join('\n\n')
}

export function canShare(messages: readonly BatchMessage[]): boolean {
  return (
    messages.length > 0 &&
    messages.length <= MAX_MESSAGES &&
    messages.every((m) => !m.encrypted && m.selectable !== false && !!m.body.trim())
  )
}

export function attachmentCount(messages: readonly BatchMessage[]): number {
  return messages.reduce((total, m) => total + (m.attachments ?? 0), 0)
}

export type ForwardRecord = {
  version: 1
  entries: { sequence: number; authorName: string; body: string; timestamp: number | null }[]
}

function forwardUnit(source: string, messages: readonly BatchMessage[], note: string) {
  const first = messages[0]
  const merged = messages.length > 1
  const details = {
    text: merged
      ? transcript(messages)
      : [messageTime(first.timestamp), first.body].filter(Boolean).join('\n'),
    senderName: merged ? null : first.authorName,
    sourceLabel: source,
    note
  }
  const text = formatForwardedMessageText(details)
  const metadata = buildForwardedMessageMetadata({
    ...details,
    senderKind: merged ? 'person' : first.senderKind
  })
  if (merged) {
    metadata.forward_bundle = {
      version: 1,
      entries: messages.map(({ authorName, body, timestamp }, sequence) => ({
        sequence,
        authorName,
        body,
        timestamp: timestamp ?? null
      }))
    } satisfies ForwardRecord
  }
  return { text, metadata }
}

export function forwardUnits(batch: MessageBatch, individual: boolean, note: string) {
  if (!canShare(batch.messages)) {
    return null
  }
  const units = individual
    ? batch.messages.map((m, i) => forwardUnit(batch.source, [m], i === 0 ? note : ''))
    : [forwardUnit(batch.source, batch.messages, note)]
  const encoder = new TextEncoder()
  return units.every(
    ({ text, metadata }) =>
      encoder.encode(text).byteLength <= CHAT_MAX_BODY_BYTES &&
      encoder.encode(JSON.stringify(metadata)).byteLength <= CHAT_MAX_BODY_BYTES
  )
    ? units
    : null
}
