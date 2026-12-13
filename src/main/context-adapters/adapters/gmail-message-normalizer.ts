import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import type { ContextItem } from '../../../shared/context-adapters/types'

export type GmailHeader = { name: string; value: string }

export type GmailMessagePart = {
  mimeType?: string
  body?: { data?: string }
  parts?: GmailMessagePart[]
}

const GmailHeaderSchema = lazyZodSchema(() =>
  z.object({
    name: z.string(),
    value: z.string()
  })
)

const GmailMessagePartSchema: z.ZodType<GmailMessagePart> = z.lazy(() =>
  z.object({
    mimeType: z.string().optional(),
    body: z.object({ data: z.string().optional() }).optional(),
    parts: z.array(GmailMessagePartSchema).optional()
  })
)

export const GmailMessagePayloadSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    threadId: z.string().optional(),
    labelIds: z.array(z.string()).optional(),
    snippet: z.string().optional(),
    internalDate: z.string().optional(),
    payload: z
      .object({
        headers: z.array(GmailHeaderSchema).optional(),
        mimeType: z.string().optional(),
        body: z.object({ data: z.string().optional() }).optional(),
        parts: z.array(GmailMessagePartSchema).optional()
      })
      .optional()
  })
)

export type GmailMessagePayload = z.infer<typeof GmailMessagePayloadSchema>

export const GmailProfilePayloadSchema = lazyZodSchema(() =>
  z.object({
    emailAddress: z.string().optional(),
    historyId: z.string()
  })
)

export const GmailHistoryPayloadSchema = lazyZodSchema(() =>
  z.object({
    historyId: z.string(),
    nextPageToken: z.string().optional(),
    history: z
      .array(
        z.object({
          messagesAdded: z
            .array(
              z.object({ message: z.object({ id: z.string(), threadId: z.string().optional() }) })
            )
            .optional(),
          messagesDeleted: z.array(z.object({ message: z.object({ id: z.string() }) })).optional()
        })
      )
      .optional()
  })
)

export const GmailMessageListPayloadSchema = lazyZodSchema(() =>
  z.object({
    messages: z.array(z.object({ id: z.string(), threadId: z.string().optional() })).optional(),
    nextPageToken: z.string().optional()
  })
)

export const GmailSendResponseSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    threadId: z.string().optional()
  })
)

export const GmailDraftResponseSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    message: z.object({ id: z.string() }).optional()
  })
)

export const GmailThreadModifyResponseSchema = lazyZodSchema(() =>
  z.object({
    id: z.string()
  })
)

function getHeader(headers: readonly GmailHeader[] | undefined, name: string): string {
  if (!headers) {
    return ''
  }
  const lower = name.toLowerCase()
  return headers.find((h) => h.name.toLowerCase() === lower)?.value ?? ''
}

function decodeBase64Url(data: string): string {
  const padded = data.replace(/-/g, '+').replace(/_/g, '/')
  return Buffer.from(padded, 'base64').toString('utf-8')
}

function extractBodyText(payload: GmailMessagePayload['payload']): string {
  if (!payload) {
    return ''
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data)
  }
  if (payload.parts) {
    const plain = payload.parts.find((p) => p.mimeType === 'text/plain' && p.body?.data)
    if (plain?.body?.data) {
      return decodeBase64Url(plain.body.data)
    }
    for (const part of payload.parts) {
      const nested = extractBodyText(part)
      if (nested) {
        return nested
      }
    }
  }
  return ''
}

function splitRecipients(raw: string): string[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

export function encodeRawMimeMessage(params: {
  to: string
  subject: string
  body: string
}): string {
  const lines = [
    `To: ${params.to}`,
    `Subject: ${params.subject}`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    params.body
  ]
  return Buffer.from(lines.join('\r\n'), 'utf-8').toString('base64url')
}

export function normalizeGmailMessage(
  accountId: string,
  message: GmailMessagePayload,
  now: number = Date.now()
): ContextItem {
  const headers = message.payload?.headers
  const subject = getHeader(headers, 'Subject') || '(No subject)'
  const from = getHeader(headers, 'From')
  const to = getHeader(headers, 'To')
  const cc = getHeader(headers, 'Cc')
  const body = extractBodyText(message.payload) || message.snippet || ''
  const timestamp = message.internalDate ? Number(message.internalDate) : now
  const authors = from ? [from] : []
  const participants = [...new Set([...authors, ...splitRecipients(to), ...splitRecipients(cc)])]

  return {
    id: `gmail:${accountId}:${message.id}`,
    connectorId: 'gmail',
    accountId,
    kind: 'email',
    title: subject,
    snippet: message.snippet ?? body.slice(0, 200),
    body,
    authors,
    participants,
    timestamp: Number.isFinite(timestamp) ? timestamp : now,
    sourceUrl: `https://mail.google.com/mail/u/0/#inbox/${message.id}`,
    threadId: message.threadId,
    metadata: {
      gmailMessageId: message.id,
      labelIds: message.labelIds ?? []
    },
    updatedAt: now
  }
}

export function extractGmailMessageId(itemId: string): string {
  const parts = itemId.split(':')
  return parts.length >= 3 && parts[0] === 'gmail' ? parts.slice(2).join(':') : itemId
}
