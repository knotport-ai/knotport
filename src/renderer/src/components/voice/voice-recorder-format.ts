import { translate } from '@/i18n/i18n'
// Pure recorder helpers for mime negotiation, microphone error copy, level metering, and attachment creation.
import {
  MAX_CHAT_VOICE_DATA_URL_BYTES,
  type ChatVoiceAttachment
} from '../../../../shared/conversations/chat-attachments'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { voiceFailureDetail, type VoiceFailure } from './voice-failure'
import { blobToDataUrl } from './voice-transcription'
import {
  extractVoiceWaveformFromAudioBlob,
  isVoiceWaveformFlatOrSparse
} from './voice-waveform-extraction'

export const VOICE_SAMPLE_INTERVAL_MS = 80
export const VOICE_LIVE_WAVEFORM_BARS = 32
export const VOICE_BITS_PER_SECOND = 24_000

export function pickVoiceRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined
  }
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate))
}

export function recordingUnavailableMessage(): string {
  return translate(
    'voice.noRecording',
    'Microphone recording is not available in this environment.'
  )
}

export function shortRecordingMessage(): string {
  return translate(
    'voice.tooShort',
    'Recording is too short. Hold or speak for at least half a second.'
  )
}

export function voiceMicrophoneFailure(error: unknown): VoiceFailure {
  const name = error instanceof Error ? error.name : ''
  const message = error instanceof Error ? error.message : ''
  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    /permission|denied|not allowed/i.test(message)
  ) {
    return {
      kind: 'microphone_permission_denied',
      message: voiceFailureDetail({ kind: 'microphone_permission_denied', message })
    }
  }
  if (name === 'NotFoundError' || /no.*microphone|device not found/i.test(message)) {
    return {
      kind: 'generic',
      message: translate(
        'auto.components.settings.VoiceMicrophoneSetting.noMicrophoneFound',
        'No microphone was found. Connect one, then try again.'
      )
    }
  }
  return { kind: 'generic', message: message || 'Could not start microphone recording.' }
}

export function createVoiceAnalyserMeter(stream: MediaStream): {
  context: AudioContext
  sampleLevel: () => number | null
} | null {
  let context: AudioContext | undefined
  try {
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) {
      return null
    }
    context = new AudioCtx()
    const audio = context
    if (context.state === 'suspended') {
      void context.resume().catch(() => undefined)
    }
    const source = context.createMediaStreamSource(stream)
    const analyser = context.createAnalyser()
    analyser.fftSize = 256
    analyser.smoothingTimeConstant = 0.65
    source.connect(analyser)
    const buf = new Uint8Array(new ArrayBuffer(analyser.fftSize))
    return {
      context,
      sampleLevel: () => {
        if (audio.state !== 'running') {
          return null
        }
        analyser.getByteTimeDomainData(buf)
        let sumSquares = 0
        for (let i = 0; i < buf.length; i += 1) {
          const centered = (buf[i]! - 128) / 128
          sumSquares += centered * centered
        }
        return Math.sqrt(sumSquares / buf.length)
      }
    }
  } catch {
    void context?.close().catch(() => undefined)
    return null
  }
}

export function startVoiceMediaRecorder(stream: MediaStream) {
  const mimeType = pickVoiceRecorderMimeType()
  const recorder = new MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    audioBitsPerSecond: VOICE_BITS_PER_SECOND
  })
  const chunks: Blob[] = []
  const collect = (event: BlobEvent): void => {
    if (event.data?.size) {
      chunks.push(event.data)
    }
  }
  recorder.start(200)
  recorder.addEventListener('dataavailable', collect)
  const removeListener = (): void => recorder.removeEventListener('dataavailable', collect)
  return {
    finish: () => stopMediaRecorderForBlob(recorder, chunks).finally(removeListener),
    discard: () => {
      removeListener()
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch {
          // The recorder may already have stopped after losing its input.
        }
      }
    }
  }
}

function stopMediaRecorderForBlob(recorder: MediaRecorder, chunks: readonly Blob[]): Promise<Blob> {
  const mimeType = recorder.mimeType || 'audio/webm'
  return new Promise<Blob>((resolve) => {
    if (recorder.state === 'inactive') {
      resolve(new Blob([...chunks], { type: mimeType }))
      return
    }
    const onStop = (): void => {
      recorder.removeEventListener('stop', onStop)
      resolve(new Blob([...chunks], { type: recorder.mimeType || mimeType }))
    }
    recorder.addEventListener('stop', onStop, { once: true })
    try {
      recorder.stop()
    } catch {
      recorder.removeEventListener('stop', onStop)
      resolve(new Blob([...chunks], { type: mimeType }))
    }
  })
}

export async function buildVoiceAttachmentFromBlob(params: {
  blob: Blob
  durationMs: number
  waveform: number[]
}): Promise<{ ok: true; attachment: ChatVoiceAttachment } | { ok: false; error: string }> {
  try {
    const dataUrl = await blobToDataUrl(params.blob)
    if (dataUrl.length > MAX_CHAT_VOICE_DATA_URL_BYTES) {
      return {
        ok: false,
        error: translate(
          'voice.tooLarge',
          'Voice message exceeded the maximum size limit. Try a shorter recording.'
        )
      }
    }
    const mimeType = params.blob.type?.startsWith('audio/') ? params.blob.type : 'audio/webm'
    let waveform = params.waveform
    if (isVoiceWaveformFlatOrSparse(waveform)) {
      const decodedWaveform = await extractVoiceWaveformFromAudioBlob(
        params.blob,
        VOICE_LIVE_WAVEFORM_BARS
      )
      if (decodedWaveform && decodedWaveform.length > 0) {
        waveform = decodedWaveform
      }
    }
    return {
      ok: true,
      attachment: {
        id: `voice_${createNonSecureContextUuid()}`,
        kind: 'voice',
        mimeType,
        dataUrl,
        durationMs: params.durationMs,
        waveform,
        transcript: null
      }
    }
  } catch {
    return {
      ok: false,
      error: translate('voice.prepareFailed', 'Could not prepare the voice recording.')
    }
  }
}
