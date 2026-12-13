import { describe, expect, it } from 'vitest'
import {
  attachVoiceToMetadata,
  buildMessageAttachmentsMetadata,
  encodePrivateVoiceMessageBody,
  extractMessageImageAttachments,
  extractVoiceAttachments,
  hasMessageAttachments,
  isValidChatVoiceDataUrl,
  MAX_CHAT_VOICE_DATA_URL_BYTES,
  MAX_CHAT_VOICE_DURATION_MS,
  MIN_CHAT_VOICE_DURATION_MS,
  parsePrivateVoiceMessageBody,
  type ChatImageAttachment,
  type ChatVoiceAttachment
} from './chat-attachments'

const SAMPLE_VOICE: ChatVoiceAttachment = {
  id: 'voice_01',
  kind: 'voice',
  mimeType: 'audio/webm;codecs=opus',
  dataUrl: 'data:audio/webm;codecs=opus;base64,T2dnUwACAAAAAAAAAAA=',
  durationMs: 4200,
  waveform: [0.1, 0.45, 0.9, 0.3],
  transcript: null
}

const SAMPLE_IMAGE: ChatImageAttachment = {
  id: 'img_01',
  kind: 'image',
  name: 'shot.png',
  mimeType: 'image/png',
  dataUrl: 'data:image/png;base64,iVBORw0KGgo='
}

describe('chat-attachments voice metadata and codec', () => {
  it('attaches and extracts voice attachments while preserving existing image attachments', () => {
    const withImage = buildMessageAttachmentsMetadata([SAMPLE_IMAGE], { threadId: 't1' })
    const combined = attachVoiceToMetadata(withImage, SAMPLE_VOICE)

    expect(hasMessageAttachments(combined)).toBe(true)
    expect(combined.threadId).toBe('t1')
    expect(extractMessageImageAttachments(combined)).toEqual([SAMPLE_IMAGE])
    expect(extractVoiceAttachments(combined)).toEqual([SAMPLE_VOICE])
  })

  it('accepts audio data URLs with codec parameters and rejects non-audio or oversized payloads', () => {
    expect(isValidChatVoiceDataUrl('data:audio/webm;codecs=opus;base64,AAAA')).toBe(true)
    expect(isValidChatVoiceDataUrl('data:audio/wav;base64,UklGRg==')).toBe(true)
    expect(isValidChatVoiceDataUrl('data:image/png;base64,AAAA')).toBe(false)
    expect(isValidChatVoiceDataUrl('https://example.com/audio.webm')).toBe(false)

    const oversized = `data:audio/webm;base64,${'A'.repeat(MAX_CHAT_VOICE_DATA_URL_BYTES)}`
    expect(isValidChatVoiceDataUrl(oversized)).toBe(false)
  })

  it('filters out invalid voice durations, bad URLs, and clamps waveform samples cleanly', () => {
    const metadata = {
      attachments: [
        { ...SAMPLE_VOICE, id: 'too-short', durationMs: MIN_CHAT_VOICE_DURATION_MS - 1 },
        { ...SAMPLE_VOICE, id: 'too-long', durationMs: MAX_CHAT_VOICE_DURATION_MS + 1 },
        { ...SAMPLE_VOICE, id: 'bad-url', dataUrl: 'data:text/plain;base64,SGk=' },
        { ...SAMPLE_VOICE, id: 'valid-clamped', waveform: [-0.5, 0.25678, 1.8, Number.NaN] }
      ]
    }

    const extracted = extractVoiceAttachments(metadata)
    expect(extracted).toHaveLength(1)
    expect(extracted[0]?.id).toBe('valid-clamped')
    expect(extracted[0]?.waveform).toEqual([0, 0.257, 1])
  })

  it('round-trips Private Mode encoded voice message bodies and returns null for plain text', () => {
    const encoded = encodePrivateVoiceMessageBody({
      ...SAMPLE_VOICE,
      transcript: 'Meet at 3pm'
    })
    expect(parsePrivateVoiceMessageBody(encoded)).toEqual({
      ...SAMPLE_VOICE,
      transcript: 'Meet at 3pm'
    })
    expect(parsePrivateVoiceMessageBody('Hello plain text')).toBeNull()
    expect(parsePrivateVoiceMessageBody('knotport:voice:v1:{broken')).toBeNull()
  })
})
