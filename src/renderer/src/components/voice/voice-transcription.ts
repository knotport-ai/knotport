import { translate } from '@/i18n/i18n'
// Audio encoding, waveform downsampling, duration formatting, and on-demand transcription helpers for voice messages.
import { encodePcm16MonoWav16k } from '../../../../shared/speech/wav-encoder'
import type { VoiceTranscribeAudioResult } from '../../../../shared/speech/voice-transcription-types'

const MAX_CACHED_VOICE_TRANSCRIPTS = 500
const voiceTranscriptCache = new Map<string, string>()

export function getCachedVoiceTranscript(cacheKey: string): string | null {
  const value = voiceTranscriptCache.get(cacheKey)
  if (value === undefined) {
    return null
  }
  // Refresh insertion order for LRU eviction.
  voiceTranscriptCache.delete(cacheKey)
  voiceTranscriptCache.set(cacheKey, value)
  return value
}

export function setCachedVoiceTranscript(cacheKey: string, transcript: string): void {
  const trimmed = transcript.trim()
  if (!trimmed) {
    return
  }
  voiceTranscriptCache.delete(cacheKey)
  voiceTranscriptCache.set(cacheKey, trimmed)
  while (voiceTranscriptCache.size > MAX_CACHED_VOICE_TRANSCRIPTS) {
    const oldestKey = voiceTranscriptCache.keys().next().value
    if (oldestKey === undefined) {
      break
    }
    voiceTranscriptCache.delete(oldestKey)
  }
}

export function clearCachedVoiceTranscripts(): void {
  voiceTranscriptCache.clear()
}

export function getCachedVoiceTranscriptCount(): number {
  return voiceTranscriptCache.size
}

export function formatVoiceDuration(durationMs: number): string {
  const safeMs = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0
  const totalSeconds = Math.max(0, Math.round(safeMs / 1_000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function appendVoiceTranscript(existingDraft: string, transcript: string): string {
  const trimmedTranscript = transcript.trim()
  if (!trimmedTranscript) {
    return existingDraft
  }
  if (!existingDraft.trim()) {
    return trimmedTranscript
  }
  const separator = /\s$/.test(existingDraft) ? '' : ' '
  return `${existingDraft}${separator}${trimmedTranscript}`
}

export function downsampleVoiceWaveform(samples: readonly number[], count = 32): number[] {
  if (count <= 0) {
    return []
  }
  if (samples.length === 0) {
    return Array.from({ length: count }, () => 0.12)
  }
  const outputCount = Math.min(count, samples.length)
  return Array.from({ length: outputCount }, (_, index) => {
    const start = Math.floor((index * samples.length) / outputCount)
    const end = Math.max(start + 1, Math.floor(((index + 1) * samples.length) / outputCount))
    let peak = 0.12
    for (let i = start; i < end; i += 1) {
      const value = samples[i] ?? 0
      if (Number.isFinite(value) && value > peak) {
        peak = value
      }
    }
    return Math.round(Math.max(0.12, Math.min(1, peak)) * 1_000) / 1_000
  })
}

export function displayVoiceWaveform(samples: readonly number[], count = 32): number[] {
  if (count <= 0) {
    return []
  }
  if (samples.length === 0) {
    return Array.from({ length: count }, () => 0.12)
  }
  if (samples.length >= count) {
    return downsampleVoiceWaveform(samples, count)
  }
  if (samples.length === 1 || count === 1) {
    const only = Math.max(0.12, Math.min(1, samples[0] ?? 0.12))
    return Array.from({ length: count }, () => only)
  }
  return Array.from({ length: count }, (_, index) => {
    const position = (index * (samples.length - 1)) / (count - 1)
    const lower = Math.floor(position)
    const upper = Math.min(samples.length - 1, lower + 1)
    const fraction = position - lower
    const interpolated =
      (samples[lower] ?? 0.12) * (1 - fraction) + (samples[upper] ?? 0.12) * fraction
    return Math.round(Math.max(0.12, Math.min(1, interpolated)) * 1_000) / 1_000
  })
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Failed to encode audio recording.'))
      }
    }
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read audio recording.'))
    reader.readAsDataURL(blob)
  })
}

export function parseAudioDataUrl(dataUrl: string): { mimeType: string; bytes: Uint8Array } | null {
  const match = /^data:(audio\/[a-zA-Z0-9.+-]+(?:;[a-zA-Z0-9.=+-]+)*);base64,(.+)$/.exec(dataUrl)
  if (!match?.[1] || !match[2]) {
    return null
  }
  try {
    return {
      mimeType: match[1],
      bytes: base64ToUint8Array(match[2])
    }
  } catch {
    return null
  }
}

type AudioContextConstructor = typeof AudioContext

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') {
    return null
  }
  const win = window as unknown as {
    AudioContext?: AudioContextConstructor
    webkitAudioContext?: AudioContextConstructor
  }
  return win.AudioContext ?? win.webkitAudioContext ?? null
}

/** Decodes any browser-recorded audio blob (WebM/Opus, MP4, WAV) into 16kHz mono PCM16 WAV bytes for SFSpeechRecognizer. */
export async function decodeAudioBlobToWav16k(
  blob: Blob
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const rawBuffer = await blob.arrayBuffer()
  const rawBytes = new Uint8Array(rawBuffer)
  const Ctor = getAudioContextConstructor()

  if (!Ctor) {
    return { bytes: rawBytes, mimeType: blob.type || 'audio/wav' }
  }

  const audioContext = new Ctor()
  try {
    const decoded = await audioContext.decodeAudioData(rawBuffer.slice(0))
    const channels: Float32Array[] = []
    for (let ch = 0; ch < decoded.numberOfChannels; ch += 1) {
      channels.push(decoded.getChannelData(ch))
    }
    const wavBytes = encodePcm16MonoWav16k(channels, decoded.sampleRate)
    return { bytes: wavBytes, mimeType: 'audio/wav' }
  } catch {
    // If already WAV/M4A (or decodeAudioData is unavailable in a test shim), pass through cleanly.
    return { bytes: rawBytes, mimeType: blob.type || 'audio/wav' }
  } finally {
    await audioContext.close().catch(() => undefined)
  }
}

function getVoiceTranscribeFn():
  | ((input: {
      audioBase64: string
      mimeType?: string
      locale?: string
    }) => Promise<VoiceTranscribeAudioResult>)
  | null {
  if (typeof window === 'undefined') {
    return null
  }
  const api = window.api
  if (typeof api?.voiceTranscribeAudio === 'function') {
    return api.voiceTranscribeAudio
  }
  if (typeof api?.speech?.transcribeAudio === 'function') {
    return api.speech.transcribeAudio
  }
  return null
}

export async function transcribeAudioBlob(
  blob: Blob,
  locale?: string
): Promise<VoiceTranscribeAudioResult> {
  const transcribe = getVoiceTranscribeFn()
  if (!transcribe) {
    return {
      ok: false,
      code: 'unavailable',
      message: translate(
        'voice.noTranscription',
        'Speech transcription is unavailable in this environment.'
      )
    }
  }
  const encoded = await decodeAudioBlobToWav16k(blob)
  return transcribe({
    audioBase64: uint8ArrayToBase64(encoded.bytes),
    mimeType: encoded.mimeType,
    ...(locale ? { locale } : {})
  })
}

export async function transcribeAudioDataUrl(
  dataUrl: string,
  locale?: string
): Promise<VoiceTranscribeAudioResult> {
  const parsed = parseAudioDataUrl(dataUrl)
  if (!parsed) {
    return {
      ok: false,
      code: 'audio_unreadable',
      message: translate('voice.noAudio', 'Voice message audio is unavailable.')
    }
  }
  const blob = new Blob([parsed.bytes as BlobPart], { type: parsed.mimeType })
  return transcribeAudioBlob(blob, locale)
}
