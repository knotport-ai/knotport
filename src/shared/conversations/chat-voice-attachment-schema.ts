import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  MAX_CHAT_VOICE_DURATION_MS,
  MAX_CHAT_VOICE_WAVEFORM_BARS,
  MIN_CHAT_VOICE_DURATION_MS,
  isValidChatVoiceDataUrl
} from './chat-attachments'

// A single voice note fits alongside the provider prompt in a journal page.
export const JournalVoiceAttachment = lazyZodSchema(() =>
  z
    .object({
      id: z.string().trim().min(1).max(128),
      kind: z.literal('voice'),
      mimeType: z
        .string()
        .max(96)
        .regex(/^audio\/[\w.+-]+(?:;[\w.+=-]+)*$/),
      dataUrl: z
        .string()
        .max(384 * 1024)
        .refine(isValidChatVoiceDataUrl)
        .regex(/,[A-Za-z0-9+/]+={0,2}$/),
      durationMs: z.number().min(MIN_CHAT_VOICE_DURATION_MS).max(MAX_CHAT_VOICE_DURATION_MS),
      waveform: z.array(z.number().min(0).max(1)).max(MAX_CHAT_VOICE_WAVEFORM_BARS),
      transcript: z.string().trim().min(1).max(16_384)
    })
    .strict()
)

export type JournalVoice = z.infer<typeof JournalVoiceAttachment>
