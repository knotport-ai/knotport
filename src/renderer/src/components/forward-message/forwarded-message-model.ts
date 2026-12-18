import { mediaSchema } from './batch-attachments'
import { z } from 'zod'
import type { ForwardRecord } from './message-batch'
import { isDisplayableAvatarImageUrl } from '@/components/bots/BotGroupMosaic'

export type ForwardedSenderKind = 'bot' | 'person'

export type ForwardedAvatarDescriptor = {
  kind: ForwardedSenderKind
  id?: string | null
  seed?: string | null
  url?: string | null
}

const recordSchema = z.object({
  version: z.literal(1),
  entries: z
    .array(
      z.object({
        media: z
          .array(mediaSchema)
          .max(32)
          .transform((files) => files.map((file, slot) => ({ ...file, slot })))
          .optional(),
        sequence: z.number().int().nonnegative(),
        authorName: z.string(),
        body: z.string(),
        timestamp: z.number().min(-8640000000000000).max(8640000000000000).nullable()
      })
    )
    .min(2)
    .max(50)
})
export type ParsedForwardedMessage = {
  bundle?: ForwardRecord
  senderName: string | null
  sourceLabel: string | null
  senderKind: ForwardedSenderKind | null
  avatar: ForwardedAvatarDescriptor | null
  note: string | null
  body: string
}

const MAX_FORWARDED_METADATA_AVATAR_URL_CHARS = 24_000

function trimOrNull(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeSenderKind(value: unknown): ForwardedSenderKind | null {
  return value === 'bot' || value === 'person' ? value : null
}

function normalizeDisplayableAvatarUrl(value: unknown): string | null {
  const trimmed = trimOrNull(value)
  if (!trimmed || trimmed.length > MAX_FORWARDED_METADATA_AVATAR_URL_CHARS) {
    return null
  }
  return isDisplayableAvatarImageUrl(trimmed) ? trimmed : null
}

function parseForwardHeaderLine(
  line: string
): { senderName: string | null; sourceLabel: string | null } | null {
  const trimmed = line.trim()
  if (trimmed === 'Forwarded message:') {
    return { senderName: null, sourceLabel: null }
  }
  const match = /^Forwarded from (.+):$/.exec(trimmed)
  if (!match) {
    return null
  }
  const inner = match[1]?.trim()
  if (!inner) {
    return null
  }
  const parenMatch = /^(.+?)\s+\(([^()]+)\)$/.exec(inner)
  if (parenMatch) {
    const sender = parenMatch[1]?.trim() || null
    const context = parenMatch[2]?.trim() || null
    return { senderName: sender, sourceLabel: context && context !== sender ? context : null }
  }
  return { senderName: inner, sourceLabel: null }
}

/** Parses legacy plain-text `Forwarded from <sender> (<context>):\n<body>` messages (with optional note). */
function parseLegacyForwardedBody(rawBody: string): {
  senderName: string | null
  sourceLabel: string | null
  note: string | null
  body: string
} | null {
  if (!rawBody || !rawBody.includes('Forwarded')) {
    return null
  }
  const lines = rawBody.split(/\r?\n/)
  let inFence = false
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      continue
    }
    // Must appear at the start of the message or after a blank line separating an optional note.
    if (i > 0 && (lines[i - 1]?.trim() ?? '') !== '') {
      continue
    }
    const header = parseForwardHeaderLine(line)
    if (!header) {
      continue
    }
    const body = lines.slice(i + 1).join('\n')
    if (body.trim().length === 0) {
      continue
    }
    const note = i > 0 ? lines.slice(0, i).join('\n').trim() || null : null
    return {
      senderName: header.senderName,
      sourceLabel: header.sourceLabel,
      note,
      body
    }
  }
  return null
}

function parseAvatarMetadata(raw: unknown): ForwardedAvatarDescriptor | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const record = raw as Record<string, unknown>
  const kind = normalizeSenderKind(record.kind)
  if (!kind) {
    return null
  }
  const id = trimOrNull(record.id)
  const seed = trimOrNull(record.seed)
  const url = normalizeDisplayableAvatarUrl(record.url)
  return { kind, ...(id ? { id } : {}), ...(seed ? { seed } : {}), ...(url ? { url } : {}) }
}

/** Builds structured `metadata.forwarded` payload persisted alongside forwarded text. */
export function buildForwardedMessageMetadata({
  text,
  senderName,
  sourceLabel,
  senderKind,
  senderAvatar,
  note
}: {
  text: string
  senderName?: string | null
  sourceLabel?: string | null
  senderKind?: ForwardedSenderKind | null
  senderAvatar?: ForwardedAvatarDescriptor | null
  note?: string | null
}): Record<string, unknown> {
  const cleanSender = trimOrNull(senderName)
  const cleanSourceRaw = trimOrNull(sourceLabel)
  const cleanSource = cleanSourceRaw && cleanSourceRaw !== cleanSender ? cleanSourceRaw : null
  const cleanNote = trimOrNull(note)
  const cleanBody = text.trim()
  const resolvedKind: ForwardedSenderKind = senderAvatar?.kind ?? senderKind ?? 'person'
  const cleanUrl = normalizeDisplayableAvatarUrl(senderAvatar?.url)
  const cleanId = trimOrNull(senderAvatar?.id)
  const cleanSeed = trimOrNull(senderAvatar?.seed)
  const avatar =
    cleanId || cleanSeed || cleanUrl || senderAvatar
      ? {
          kind: resolvedKind,
          ...(cleanId ? { id: cleanId } : {}),
          ...(cleanSeed ? { seed: cleanSeed } : {}),
          ...(cleanUrl ? { url: cleanUrl } : {})
        }
      : undefined

  return {
    forwarded: {
      version: 1,
      sender_name: cleanSender,
      source_label: cleanSource,
      sender_kind: resolvedKind,
      ...(avatar ? { avatar } : {}),
      ...(cleanNote ? { note: cleanNote } : {}),
      body: cleanBody
    }
  }
}

/** Detects structured `metadata.forwarded` or gracefully parses legacy forwarded plain text. */
export function parseForwardedMessage(
  rawBody: string,
  metadata?: Record<string, unknown> | null
): ParsedForwardedMessage | null {
  const rawForwarded =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? metadata.forwarded
      : undefined
  if (rawForwarded && typeof rawForwarded === 'object' && !Array.isArray(rawForwarded)) {
    const record = rawForwarded as Record<string, unknown>
    const legacyFallback = parseLegacyForwardedBody(rawBody)
    const senderName =
      trimOrNull(record.sender_name ?? record.senderName) ?? legacyFallback?.senderName ?? null
    const rawSourceLabel =
      trimOrNull(record.source_label ?? record.sourceLabel) ?? legacyFallback?.sourceLabel ?? null
    const sourceLabel = rawSourceLabel && rawSourceLabel !== senderName ? rawSourceLabel : null
    const avatar = parseAvatarMetadata(record.avatar)
    const senderKind =
      normalizeSenderKind(record.sender_kind ?? record.senderKind) ?? avatar?.kind ?? null
    const note = trimOrNull(record.note) ?? legacyFallback?.note ?? null
    const metaBody = typeof record.body === 'string' && record.body.trim() ? record.body : null
    const body = metaBody ?? legacyFallback?.body ?? rawBody.trim()
    if (body.length > 0) {
      const bundle = recordSchema.safeParse(metadata?.forward_bundle).data
      return {
        senderName,
        sourceLabel: bundle ? rawSourceLabel : sourceLabel,
        senderKind,
        avatar,
        note,
        body,
        ...(bundle ? { bundle } : {})
      }
    }
  }

  const legacy = parseLegacyForwardedBody(rawBody)
  if (!legacy) {
    return null
  }
  return {
    senderName: legacy.senderName,
    sourceLabel: legacy.sourceLabel,
    senderKind: null,
    avatar: null,
    note: legacy.note,
    body: legacy.body
  }
}
