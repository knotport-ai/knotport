import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { ContextItem } from '../../../shared/context-adapters/types'

const SNIPPET_MAX_LEN = 280

export const SlackChannelSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    name: z.string().optional(),
    is_im: z.boolean().optional(),
    is_mpim: z.boolean().optional(),
    user: z.string().optional()
  })
)

export const SlackConversationsListResponseSchema = lazyZodSchema(() =>
  z.object({
    ok: z.boolean(),
    error: z.string().optional(),
    channels: z.array(SlackChannelSchema).default([])
  })
)

export const SlackMessageSchema = lazyZodSchema(() =>
  z.object({
    ts: z.string(),
    thread_ts: z.string().optional(),
    user: z.string().optional(),
    bot_id: z.string().optional(),
    text: z.string().default(''),
    subtype: z.string().optional()
  })
)

export const SlackConversationsHistoryResponseSchema = lazyZodSchema(() =>
  z.object({
    ok: z.boolean(),
    error: z.string().optional(),
    has_more: z.boolean().optional(),
    messages: z.array(SlackMessageSchema).default([])
  })
)

export const SlackPostMessageResponseSchema = lazyZodSchema(() =>
  z.object({
    ok: z.boolean(),
    error: z.string().optional(),
    channel: z.string().optional(),
    ts: z.string().optional()
  })
)

export function parseSlackTimestampMs(ts: string): number {
  const numeric = Number.parseFloat(ts)
  return Number.isFinite(numeric) ? Math.floor(numeric * 1000) : Date.now()
}

function buildSnippet(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  return normalized.length > SNIPPET_MAX_LEN
    ? `${normalized.slice(0, SNIPPET_MAX_LEN - 1)}…`
    : normalized
}

export function normalizeSlackMessage(
  accountId: string,
  channel: { id: string; label: string; isDirectMessage: boolean },
  message: z.infer<typeof SlackMessageSchema>
): ContextItem {
  const timestamp = parseSlackTimestampMs(message.ts)
  const author = message.user ?? message.bot_id ?? 'unknown'
  const text = message.text
  const prefix = channel.isDirectMessage ? `DM ${channel.label}` : `#${channel.label}`

  return {
    id: `slack:${accountId}:${channel.id}:${message.ts}`,
    connectorId: 'slack',
    accountId,
    kind: 'message',
    title: `${prefix}: ${buildSnippet(text || '(empty message)')}`,
    snippet: buildSnippet(text),
    body: text,
    authors: [author],
    participants: [author],
    timestamp,
    threadId: `${channel.id}:${message.thread_ts ?? message.ts}`,
    metadata: {
      channelId: channel.id,
      channelLabel: channel.label,
      isDirectMessage: channel.isDirectMessage,
      ts: message.ts,
      threadTs: message.thread_ts ?? null,
      subtype: message.subtype ?? null
    },
    updatedAt: timestamp
  }
}
