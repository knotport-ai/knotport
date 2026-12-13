// Shared image and voice attachment models and metadata helpers for People 1:1 DM, Private Mode, and unified group chat messages.

export const MAX_CHAT_IMAGE_ATTACHMENTS = 10
export const MAX_CHAT_IMAGE_DATA_URL_BYTES = 1_200_000
export const MAX_CHAT_ATTACHMENTS_TOTAL_BYTES = 3_500_000

export const MAX_CHAT_VOICE_ATTACHMENTS = 4
export const MAX_CHAT_VOICE_DATA_URL_BYTES = 2_000_000
export const MAX_CHAT_VOICE_DURATION_MS = 60_000
export const MIN_CHAT_VOICE_DURATION_MS = 500
export const MAX_CHAT_VOICE_WAVEFORM_BARS = 64

export type ChatImageAttachment = {
  id: string
  kind: 'image'
  name: string
  mimeType: string
  dataUrl: string
  width?: number
  height?: number
  sizeBytes?: number
}

export type ChatVoiceAttachment = {
  id: string
  kind: 'voice'
  mimeType: string
  dataUrl: string
  durationMs: number
  waveform: readonly number[]
  transcript?: string | null
}

export type ChatAttachment = ChatImageAttachment | ChatVoiceAttachment

const IMAGE_DATA_URL_PREFIX = /^data:image\/[a-zA-Z0-9.+-]+;base64,/
const AUDIO_DATA_URL_PREFIX = /^data:audio\/[a-zA-Z0-9.+-]+(?:;[a-zA-Z0-9.=+-]+)*;base64,/
const PRIVATE_VOICE_BODY_PREFIX = 'knotport:voice:v1:'

export function isValidChatImageDataUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_CHAT_IMAGE_DATA_URL_BYTES &&
    IMAGE_DATA_URL_PREFIX.test(value)
  )
}

export function isValidChatVoiceDataUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_CHAT_VOICE_DATA_URL_BYTES &&
    AUDIO_DATA_URL_PREFIX.test(value)
  )
}

function normalizeVoiceWaveform(raw: unknown): number[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const bars: number[] = []
  for (const sample of raw) {
    if (typeof sample !== 'number' || !Number.isFinite(sample)) {
      continue
    }
    const clamped = Math.max(0, Math.min(1, sample))
    bars.push(Math.round(clamped * 1_000) / 1_000)
    if (bars.length >= MAX_CHAT_VOICE_WAVEFORM_BARS) {
      break
    }
  }
  return bars
}

function parseVoiceAttachmentCandidate(item: unknown): ChatVoiceAttachment | null {
  if (typeof item !== 'object' || item === null) {
    return null
  }
  const candidate = item as Record<string, unknown>
  if (candidate.kind !== 'voice') {
    return null
  }
  if (
    typeof candidate.id !== 'string' ||
    !candidate.id.trim() ||
    !isValidChatVoiceDataUrl(candidate.dataUrl)
  ) {
    return null
  }
  if (
    typeof candidate.durationMs !== 'number' ||
    !Number.isFinite(candidate.durationMs) ||
    candidate.durationMs < MIN_CHAT_VOICE_DURATION_MS ||
    candidate.durationMs > MAX_CHAT_VOICE_DURATION_MS
  ) {
    return null
  }
  const mimeType =
    typeof candidate.mimeType === 'string' && candidate.mimeType.startsWith('audio/')
      ? candidate.mimeType
      : 'audio/webm'
  const transcript =
    typeof candidate.transcript === 'string'
      ? candidate.transcript
      : candidate.transcript === null
        ? null
        : undefined
  return {
    id: candidate.id.trim(),
    kind: 'voice',
    mimeType,
    dataUrl: candidate.dataUrl,
    durationMs: Math.round(candidate.durationMs),
    waveform: normalizeVoiceWaveform(candidate.waveform),
    ...(transcript !== undefined ? { transcript } : {})
  }
}

function serializeVoiceAttachment(voice: ChatVoiceAttachment): ChatVoiceAttachment {
  return {
    id: voice.id.trim(),
    kind: 'voice',
    mimeType: voice.mimeType.startsWith('audio/') ? voice.mimeType : 'audio/webm',
    dataUrl: voice.dataUrl,
    durationMs: Math.max(
      MIN_CHAT_VOICE_DURATION_MS,
      Math.min(MAX_CHAT_VOICE_DURATION_MS, Math.round(voice.durationMs))
    ),
    waveform: normalizeVoiceWaveform(voice.waveform),
    ...(voice.transcript !== undefined ? { transcript: voice.transcript } : {})
  }
}

export function extractMessageImageAttachments(
  metadata: Record<string, unknown> | undefined
): ChatImageAttachment[] {
  const raw = metadata?.attachments
  if (!Array.isArray(raw)) {
    return []
  }
  const result: ChatImageAttachment[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) {
      continue
    }
    const candidate = item as Record<string, unknown>
    if (candidate.kind !== 'image') {
      continue
    }
    if (
      typeof candidate.id !== 'string' ||
      !candidate.id.trim() ||
      !isValidChatImageDataUrl(candidate.dataUrl)
    ) {
      continue
    }
    const name =
      typeof candidate.name === 'string' && candidate.name.trim()
        ? candidate.name.trim()
        : 'image.png'
    const mimeType =
      typeof candidate.mimeType === 'string' && candidate.mimeType.startsWith('image/')
        ? candidate.mimeType
        : 'image/png'
    result.push({
      id: candidate.id,
      kind: 'image',
      name,
      mimeType,
      dataUrl: candidate.dataUrl,
      ...(typeof candidate.width === 'number' && Number.isFinite(candidate.width)
        ? { width: candidate.width }
        : {}),
      ...(typeof candidate.height === 'number' && Number.isFinite(candidate.height)
        ? { height: candidate.height }
        : {}),
      ...(typeof candidate.sizeBytes === 'number' && Number.isFinite(candidate.sizeBytes)
        ? { sizeBytes: candidate.sizeBytes }
        : {})
    })
    if (result.length >= MAX_CHAT_IMAGE_ATTACHMENTS) {
      break
    }
  }
  return result
}

export function extractVoiceAttachments(
  metadata: Record<string, unknown> | undefined
): ChatVoiceAttachment[] {
  const raw = metadata?.attachments
  if (!Array.isArray(raw)) {
    return []
  }
  const result: ChatVoiceAttachment[] = []
  for (const item of raw) {
    const parsed = parseVoiceAttachmentCandidate(item)
    if (!parsed) {
      continue
    }
    result.push(parsed)
    if (result.length >= MAX_CHAT_VOICE_ATTACHMENTS) {
      break
    }
  }
  return result
}

export function attachVoiceToMetadata(
  metadata: Record<string, unknown> | undefined,
  voice: ChatVoiceAttachment
): Record<string, unknown> {
  const existing = Array.isArray(metadata?.attachments) ? metadata.attachments : []
  const normalized = serializeVoiceAttachment(voice)
  if (!normalized.id || !isValidChatVoiceDataUrl(normalized.dataUrl)) {
    throw new Error('Invalid voice attachment payload')
  }
  return {
    ...metadata,
    attachments: [...existing, normalized]
  }
}

export function encodePrivateVoiceMessageBody(voice: ChatVoiceAttachment): string {
  const normalized = serializeVoiceAttachment(voice)
  if (!normalized.id || !isValidChatVoiceDataUrl(normalized.dataUrl)) {
    throw new Error('Invalid voice attachment payload')
  }
  return `${PRIVATE_VOICE_BODY_PREFIX}${JSON.stringify(normalized)}`
}

export function parsePrivateVoiceMessageBody(body: string): ChatVoiceAttachment | null {
  if (!body.startsWith(PRIVATE_VOICE_BODY_PREFIX)) {
    return null
  }
  try {
    const parsed = JSON.parse(body.slice(PRIVATE_VOICE_BODY_PREFIX.length)) as unknown
    return parseVoiceAttachmentCandidate(parsed)
  } catch {
    return null
  }
}

export function hasMessageAttachments(metadata: Record<string, unknown> | undefined): boolean {
  const raw = metadata?.attachments
  return Array.isArray(raw) && raw.length > 0
}

export function buildMessageAttachmentsMetadata(
  attachments: readonly ChatImageAttachment[],
  baseMetadata?: Record<string, unknown>
): Record<string, unknown> | undefined {
  if (attachments.length === 0) {
    return baseMetadata
  }
  return {
    ...baseMetadata,
    attachments: attachments.map((item) => ({
      id: item.id,
      kind: item.kind,
      name: item.name,
      mimeType: item.mimeType,
      dataUrl: item.dataUrl,
      ...(item.width !== undefined ? { width: item.width } : {}),
      ...(item.height !== undefined ? { height: item.height } : {}),
      ...(item.sizeBytes !== undefined ? { sizeBytes: item.sizeBytes } : {})
    }))
  }
}
