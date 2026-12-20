import { z } from 'zod'
import { translate } from '@/i18n/i18n'
import {
  extractMessageImageAttachments,
  extractVoiceAttachments,
  MAX_CHAT_IMAGE_DATA_URL_BYTES,
  MAX_CHAT_VOICE_DATA_URL_BYTES,
  MAX_CHAT_VOICE_DURATION_MS,
  MIN_CHAT_VOICE_DURATION_MS,
  type ChatAttachment
} from '../../../../shared/conversations/chat-attachments'

const raster = /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/
const audio =
  /^data:audio\/(?:webm|mp4|mpeg|ogg|wav)(?:;codecs=[a-z0-9.-]+)?;base64,[A-Za-z0-9+/]+={0,2}$/i

export function attachmentName(value: string) {
  return (
    value
      .split(/[?#]/)[0]!
      .split(/[\\/]/)
      .at(-1)
      ?.replace(/[\p{Cc}\p{Cf}]/gu, '')
      .trim()
      .slice(0, 255) || translate('batch.file', 'Attachment')
  )
}

export const mediaSchema = z
  .object({
    kind: z.enum(['image', 'voice', 'file']),
    name: z.string().max(255).transform(attachmentName),
    mimeType: z
      .string()
      .regex(/^[\w.+-]+\/[\w.+-]+$/)
      .max(96),
    dataUrl: z.string().max(MAX_CHAT_VOICE_DATA_URL_BYTES).optional(),
    durationMs: z
      .number()
      .min(MIN_CHAT_VOICE_DURATION_MS)
      .max(MAX_CHAT_VOICE_DURATION_MS)
      .optional(),
    waveform: z.array(z.number().min(0).max(1)).max(64).optional()
  })
  .refine(
    (m) =>
      !m.dataUrl ||
      (m.dataUrl.startsWith(`data:${m.mimeType};`) &&
        ((m.kind === 'image' &&
          m.dataUrl.length <= MAX_CHAT_IMAGE_DATA_URL_BYTES &&
          raster.test(m.dataUrl)) ||
          (m.kind === 'voice' && !!m.durationMs && audio.test(m.dataUrl))))
  )

export type Media = z.infer<typeof mediaSchema>
export type SelectedMedia = Media & { readImage?: () => Promise<string | undefined> }

export function imageMedia(name: string, url?: string): Media {
  const fallback = { kind: 'image' as const, name: attachmentName(name), mimeType: 'image/png' }
  if (!url || url.length > MAX_CHAT_IMAGE_DATA_URL_BYTES || !raster.test(url)) {
    return fallback
  }
  return { ...fallback, mimeType: url.slice(5, url.indexOf(';')), dataUrl: url }
}

const messageMediaCache = new WeakMap<Record<string, unknown>, Media[]>()

// Only embedded media travels between audiences. Document grants, source ids and URLs stay behind.
export function messageMedia(metadata?: Record<string, unknown>): Media[] {
  if (!metadata) {
    return []
  }
  const cached = messageMediaCache.get(metadata)
  if (cached) {
    return cached
  }
  const entries = metadata.attachments
  if (!Array.isArray(entries)) {
    const empty: Media[] = []
    messageMediaCache.set(metadata, empty)
    return empty
  }
  const result = entries.slice(0, 32).map((entry: unknown) => {
    const one = { attachments: [entry] }
    const image = extractMessageImageAttachments(one)[0]
    if (image) {
      return imageMedia(image.name, image.dataUrl)
    }
    const voice = extractVoiceAttachments(one)[0]
    if (voice && audio.test(voice.dataUrl)) {
      const mimeType = voice.dataUrl.slice(5, voice.dataUrl.indexOf(';'))
      return {
        kind: 'voice' as const,
        name: translate('voice.bubble.voiceMessage', 'Voice message'),
        mimeType,
        dataUrl: voice.dataUrl,
        durationMs: voice.durationMs,
        waveform: [...voice.waveform]
      }
    }
    const raw = z
      .object({
        name: z.string().optional(),
        mimeType: z
          .string()
          .regex(/^[\w.+-]+\/[\w.+-]+$/)
          .max(96)
          .optional()
          .catch(undefined)
      })
      .safeParse(entry).data
    return {
      kind: 'file' as const,
      name: attachmentName(raw?.name ?? ''),
      mimeType: raw?.mimeType ?? 'application/octet-stream'
    }
  })
  messageMediaCache.set(metadata, result)
  return result
}

export function chatAttachments(media: readonly Media[]): ChatAttachment[] {
  const result: ChatAttachment[] = []
  for (const [index, m] of media.entries()) {
    if (!m.dataUrl) {
      continue
    }
    const common = { id: `attachment-${index}`, dataUrl: m.dataUrl, mimeType: m.mimeType }
    if (m.kind === 'image') {
      result.push({ ...common, kind: 'image', name: m.name })
    }
    if (m.kind === 'voice' && m.durationMs) {
      result.push({
        ...common,
        kind: 'voice',
        durationMs: m.durationMs,
        waveform: m.waveform ?? []
      })
    }
  }
  return result
}

export function mediaSummary(m: Media) {
  return m.dataUrl
    ? translate('batch.included', 'Attachment: {{name}}', { name: m.name })
    : translate('batch.summary', 'Name only: {{name}}', { name: m.name })
}
