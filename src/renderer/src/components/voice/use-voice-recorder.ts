// Web Audio MediaRecorder + live AnalyserNode waveform hook for Option V1 Unified Recording Rail.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  MAX_CHAT_VOICE_DURATION_MS,
  MIN_CHAT_VOICE_DURATION_MS,
  type ChatVoiceAttachment
} from '../../../../shared/conversations/chat-attachments'
import { downsampleVoiceWaveform, transcribeAudioBlob } from './voice-transcription'
import {
  buildVoiceAttachmentFromBlob,
  createVoiceAnalyserMeter,
  formatVoiceMicrophoneError,
  shortRecordingMessage,
  recordingUnavailableMessage,
  pickVoiceRecorderMimeType,
  startVoiceWaveformSampler,
  stopMediaRecorderForBlob,
  VOICE_BITS_PER_SECOND,
  VOICE_LIVE_WAVEFORM_BARS
} from './voice-recorder-format'

export type VoiceRecorderPhase =
  | 'idle'
  | 'recording'
  | 'transcribing'
  | 'transcription-error'
  | 'error'

export type VoiceRecorderState = {
  phase: VoiceRecorderPhase
  durationMs: number
  waveformSamples: readonly number[]
  error: string | null
}

const INITIAL_STATE: VoiceRecorderState = {
  phase: 'idle',
  durationMs: 0,
  waveformSamples: [],
  error: null
}

export type UseVoiceRecorderResult = {
  state: VoiceRecorderState
  start: () => Promise<boolean>
  cancel: () => void
  finishForVoiceMessage: () => Promise<ChatVoiceAttachment | null>
  finishForTranscription: (locale?: string) => Promise<string | null>
}

export function useVoiceRecorder({
  disabled = false,
  onMaxDurationReached
}: {
  disabled?: boolean
  onMaxDurationReached?: () => void
} = {}): UseVoiceRecorderResult {
  const [state, setState] = useState<VoiceRecorderState>(INITIAL_STATE)
  const stateRef = useRef(state)
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const meterRef = useRef<ReturnType<typeof createVoiceAnalyserMeter>>(null)
  const stopSamplerRef = useRef<(() => void) | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const samplesRef = useRef<number[]>([])
  const startedAtRef = useRef<number>(0)
  const generationRef = useRef(0)
  const lastBlobRef = useRef<Blob | null>(null)
  const onMaxRef = useRef(onMaxDurationReached)
  useEffect(() => {
    onMaxRef.current = onMaxDurationReached
  }, [onMaxDurationReached])

  const commit = useCallback(
    (next: VoiceRecorderState | ((current: VoiceRecorderState) => VoiceRecorderState)) => {
      const value = typeof next === 'function' ? next(stateRef.current) : next
      stateRef.current = value
      setState(value)
    },
    []
  )

  const cleanupMedia = useCallback(() => {
    stopSamplerRef.current?.()
    stopSamplerRef.current = null
    const stream = streamRef.current
    streamRef.current = null
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop()
      }
    }
    const meter = meterRef.current
    meterRef.current = null
    if (meter) {
      void meter.context.close().catch(() => undefined)
    }
  }, [])

  const stopRecorderAndCollect = useCallback(async () => {
    const recorder = recorderRef.current
    recorderRef.current = null
    const elapsed = startedAtRef.current ? Date.now() - startedAtRef.current : 0
    const durationMs = Math.min(
      MAX_CHAT_VOICE_DURATION_MS,
      Math.max(stateRef.current.durationMs, elapsed)
    )
    const waveform = downsampleVoiceWaveform(samplesRef.current, VOICE_LIVE_WAVEFORM_BARS)
    if (!recorder) {
      cleanupMedia()
      return null
    }
    const blob = await stopMediaRecorderForBlob(recorder, chunksRef.current)
    cleanupMedia()
    return { blob, durationMs, waveform }
  }, [cleanupMedia])

  const cancel = useCallback(() => {
    generationRef.current += 1
    const recorder = recorderRef.current
    recorderRef.current = null
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        // Ignore already-stopped MediaRecorder errors during cancel.
      }
    }
    chunksRef.current = []
    samplesRef.current = []
    lastBlobRef.current = null
    cleanupMedia()
    commit(INITIAL_STATE)
  }, [cleanupMedia, commit])

  const start = useCallback(async (): Promise<boolean> => {
    // A failed recording or transcription may be replaced by a fresh recording.
    const phase = stateRef.current.phase
    if (disabled || (phase !== 'idle' && phase !== 'error' && phase !== 'transcription-error')) {
      return false
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      commit({
        ...INITIAL_STATE,
        phase: 'error',
        error: recordingUnavailableMessage()
      })
      return false
    }
    const generation = ++generationRef.current
    chunksRef.current = []
    samplesRef.current = []
    lastBlobRef.current = null
    cleanupMedia()

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (generation !== generationRef.current) {
        for (const track of stream.getTracks()) {
          track.stop()
        }
        return false
      }
      streamRef.current = stream
      const mimeType = pickVoiceRecorderMimeType()
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: VOICE_BITS_PER_SECOND
      })
      recorderRef.current = recorder
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data)
        }
      })
      meterRef.current = createVoiceAnalyserMeter(stream)
      startedAtRef.current = Date.now()
      recorder.start(200)
      commit({ phase: 'recording', durationMs: 0, waveformSamples: [], error: null })
      stopSamplerRef.current = startVoiceWaveformSampler({
        maxDurationMs: MAX_CHAT_VOICE_DURATION_MS,
        isActive: () =>
          generation === generationRef.current && stateRef.current.phase === 'recording',
        onSample: () => {
          const elapsedMs = Math.min(MAX_CHAT_VOICE_DURATION_MS, Date.now() - startedAtRef.current)
          samplesRef.current.push(meterRef.current ? meterRef.current.sampleLevel() : 0.16)
          commit((current) => ({
            ...current,
            durationMs: elapsedMs,
            waveformSamples: downsampleVoiceWaveform(
              samplesRef.current.slice(-48),
              VOICE_LIVE_WAVEFORM_BARS
            )
          }))
          if (elapsedMs >= MAX_CHAT_VOICE_DURATION_MS) {
            onMaxRef.current?.()
          }
        },
        onMaxDuration: () => {
          commit((current) => ({ ...current, durationMs: MAX_CHAT_VOICE_DURATION_MS }))
          onMaxRef.current?.()
        }
      })
      return true
    } catch (error) {
      cleanupMedia()
      if (generation === generationRef.current) {
        commit({ ...INITIAL_STATE, phase: 'error', error: formatVoiceMicrophoneError(error) })
      }
      return false
    }
  }, [cleanupMedia, commit, disabled])

  const finishForVoiceMessage = useCallback(async (): Promise<ChatVoiceAttachment | null> => {
    if (stateRef.current.phase !== 'recording') {
      return null
    }
    const generation = generationRef.current
    const collected = await stopRecorderAndCollect()
    if (generation !== generationRef.current || !collected) {
      return null
    }
    if (collected.durationMs < MIN_CHAT_VOICE_DURATION_MS) {
      commit({
        ...INITIAL_STATE,
        phase: 'error',
        error: shortRecordingMessage()
      })
      return null
    }
    const built = await buildVoiceAttachmentFromBlob(collected)
    if (generation !== generationRef.current) {
      return null
    }
    if (!built.ok) {
      commit({ ...INITIAL_STATE, phase: 'error', error: built.error })
      return null
    }
    commit(INITIAL_STATE)
    return built.attachment
  }, [commit, stopRecorderAndCollect])

  const finishForTranscription = useCallback(
    async (locale?: string): Promise<string | null> => {
      const generation = generationRef.current
      let blob: Blob | null = null
      let durationMs = stateRef.current.durationMs
      let waveform: readonly number[] = stateRef.current.waveformSamples
      if (stateRef.current.phase === 'recording') {
        const collected = await stopRecorderAndCollect()
        if (generation !== generationRef.current || !collected) {
          return null
        }
        blob = collected.blob
        durationMs = collected.durationMs
        waveform = collected.waveform
      } else if (stateRef.current.phase === 'transcription-error' && lastBlobRef.current) {
        blob = lastBlobRef.current
      } else {
        return null
      }
      if (blob.size === 0) {
        commit({ ...INITIAL_STATE, phase: 'error' })
        return null
      }
      lastBlobRef.current = blob
      commit({ phase: 'transcribing', durationMs, waveformSamples: waveform, error: null })
      try {
        const result = await transcribeAudioBlob(blob, locale)
        if (generation !== generationRef.current) {
          return null
        }
        if (result.ok) {
          lastBlobRef.current = null
          commit(INITIAL_STATE)
          return result.text
        }
        commit({
          ...stateRef.current,
          phase: 'transcription-error',
          error: result.message
        })
        return null
      } catch (error) {
        if (generation === generationRef.current) {
          commit({
            ...stateRef.current,
            phase: 'transcription-error',
            error:
              error instanceof Error
                ? error.message
                : 'Could not transcribe this recording. Try again.'
          })
        }
        return null
      }
    },
    [commit, stopRecorderAndCollect]
  )

  useEffect(
    () => () => {
      generationRef.current += 1
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop()
        } catch {
          // Ignore unmount stop errors.
        }
      }
      recorderRef.current = null
      cleanupMedia()
    },
    [cleanupMedia]
  )

  return { state, start, cancel, finishForVoiceMessage, finishForTranscription }
}
