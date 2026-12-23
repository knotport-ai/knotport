import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  MAX_CHAT_VOICE_DURATION_MS,
  MIN_CHAT_VOICE_DURATION_MS,
  type ChatVoiceAttachment
} from '../../../../shared/conversations/chat-attachments'
import { downsampleVoiceWaveform, transcribeAudioBlob } from './voice-transcription'
import {
  createVoiceAnalyserMeter,
  voiceMicrophoneFailure,
  shortRecordingMessage,
  recordingUnavailableMessage,
  startVoiceMediaRecorder,
  VOICE_LIVE_WAVEFORM_BARS,
  VOICE_SAMPLE_INTERVAL_MS
} from './voice-recorder-format'
import { voiceFailureFromError, voiceFailureFromResult } from './voice-failure'
import {
  recorderFailure,
  INITIAL_VOICE_RECORDER_STATE,
  type VoiceRecorderState
} from './voice-recorder-state'
import { prepareVoiceMessage, type VoiceMessageDelivery } from './prepare-voice-message'

export type UseVoiceRecorderResult = {
  state: VoiceRecorderState
  readLevel: () => number | null
  start: () => Promise<boolean>
  cancel: () => void
  finishForVoiceMessage: (delivery?: VoiceMessageDelivery) => Promise<ChatVoiceAttachment | null>
  finishForTranscription: (locale?: string) => Promise<string | null>
}

export function useVoiceRecorder({
  disabled = false,
  scopeKey,
  draftRef
}: {
  disabled?: boolean
  scopeKey?: string
  draftRef?: RefObject<{ focus: () => void } | null>
} = {}): UseVoiceRecorderResult {
  const [state, setState] = useState<VoiceRecorderState>(INITIAL_VOICE_RECORDER_STATE)
  const stateRef = useRef(state)
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<ReturnType<typeof startVoiceMediaRecorder> | null>(null)
  const meterRef = useRef<ReturnType<typeof createVoiceAnalyserMeter>>(null)
  const stopTimersRef = useRef<(() => void) | null>(null)
  const startingRef = useRef(false)
  const samplesRef = useRef<number[]>([])
  const startedAtRef = useRef<number>(0)
  const generationRef = useRef(0)
  const retainedCaptureRef = useRef<{ blob: Blob; durationMs: number; waveform: number[] } | null>(
    null
  )
  const hadRail = useRef(false)
  useLayoutEffect(() => {
    if (hadRail.current && state.phase === 'idle' && !disabled) {
      draftRef?.current?.focus()
    }
    hadRail.current = state.phase !== 'idle'
  }, [disabled, draftRef, state.phase])

  const readLevel = useCallback(() => meterRef.current?.sampleLevel() ?? null, [])

  const commit = useCallback(
    (next: VoiceRecorderState | ((current: VoiceRecorderState) => VoiceRecorderState)) => {
      const previous = stateRef.current
      const value = typeof next === 'function' ? next(stateRef.current) : next
      stateRef.current = value
      setState(
        value.phase === 'idle' && previous.phase !== 'idle'
          ? { ...value, departing: previous }
          : value
      )
    },
    []
  )

  const cleanupMedia = useCallback(() => {
    stopTimersRef.current?.()
    stopTimersRef.current = null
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
    const elapsed = performance.now() - startedAtRef.current
    const durationMs = Math.min(
      MAX_CHAT_VOICE_DURATION_MS,
      Math.max(stateRef.current.durationMs, elapsed)
    )
    const waveform = downsampleVoiceWaveform(samplesRef.current, VOICE_LIVE_WAVEFORM_BARS)
    if (!recorder) {
      cleanupMedia()
      return null
    }
    commit({ phase: 'stopping', durationMs, waveformSamples: waveform, error: null })
    const blob = recorder.finish()
    cleanupMedia()
    return { blob: await blob, durationMs, waveform }
  }, [cleanupMedia, commit])

  const disposeRecording = useCallback(() => {
    generationRef.current += 1
    startingRef.current = false
    recorderRef.current?.discard()
    recorderRef.current = null
    samplesRef.current = []
    retainedCaptureRef.current = null
    cleanupMedia()
  }, [cleanupMedia])

  const cancel = useCallback(() => {
    disposeRecording()
    commit(INITIAL_VOICE_RECORDER_STATE)
  }, [commit, disposeRecording])

  const start = useCallback(async (): Promise<boolean> => {
    // A failed recording or transcription may be replaced by a fresh recording.
    const phase = stateRef.current.phase
    if (
      disabled ||
      startingRef.current ||
      (phase !== 'idle' &&
        phase !== 'error' &&
        phase !== 'transcription-error' &&
        phase !== 'voice-send-error')
    ) {
      return false
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      commit({
        ...INITIAL_VOICE_RECORDER_STATE,
        phase: 'error',
        error: recordingUnavailableMessage()
      })
      return false
    }
    const generation = ++generationRef.current
    startingRef.current = true
    samplesRef.current = []
    retainedCaptureRef.current = null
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
      meterRef.current = createVoiceAnalyserMeter(stream)
      recorderRef.current = startVoiceMediaRecorder(stream)
      startedAtRef.current = performance.now()
      commit({ phase: 'recording', durationMs: 0, waveformSamples: [], error: null })
      const sampleTimer = window.setInterval(() => {
        const elapsed = performance.now() - startedAtRef.current
        const durationMs = Math.floor(elapsed / 1000) * 1000
        const rms = readLevel()
        samplesRef.current.push(rms === null ? 0.16 : Math.max(0.12, Math.min(1, rms * 3.4)))
        if (durationMs > stateRef.current.durationMs) {
          commit((current) => ({ ...current, durationMs }))
        }
      }, VOICE_SAMPLE_INTERVAL_MS)
      const maxTimer = window.setTimeout(() => {
        void stopRecorderAndCollect().then((collected) => {
          if (generation === generationRef.current && collected) {
            retainedCaptureRef.current = collected
            commit({
              phase: 'review',
              durationMs: collected.durationMs,
              waveformSamples: collected.waveform,
              error: null
            })
          }
        })
      }, MAX_CHAT_VOICE_DURATION_MS)
      stopTimersRef.current = () => {
        window.clearInterval(sampleTimer)
        window.clearTimeout(maxTimer)
      }
      return true
    } catch (error) {
      cleanupMedia()
      if (generation === generationRef.current) {
        commit({
          ...INITIAL_VOICE_RECORDER_STATE,
          ...recorderFailure('error', voiceMicrophoneFailure(error))
        })
      }
      return false
    } finally {
      if (generation === generationRef.current) {
        startingRef.current = false
      }
    }
  }, [cleanupMedia, commit, disabled, readLevel, stopRecorderAndCollect])

  const finishForVoiceMessage = useCallback(
    async (delivery?: VoiceMessageDelivery): Promise<ChatVoiceAttachment | null> => {
      const phase = stateRef.current.phase
      if (phase !== 'recording' && phase !== 'review' && phase !== 'voice-send-error') {
        return null
      }
      const generation = generationRef.current
      const isCurrent = () => generation === generationRef.current
      const collected =
        phase === 'recording' ? await stopRecorderAndCollect() : retainedCaptureRef.current
      if (!isCurrent() || !collected) {
        return null
      }
      if (collected.durationMs < MIN_CHAT_VOICE_DURATION_MS) {
        commit({ ...INITIAL_VOICE_RECORDER_STATE, phase: 'error', error: shortRecordingMessage() })
        return null
      }
      retainedCaptureRef.current = delivery ? collected : null
      commit({
        ...stateRef.current,
        phase: delivery ? 'transcribing' : 'stopping',
        error: null,
        failure: undefined
      })
      const result = await prepareVoiceMessage(collected, isCurrent, delivery)
      if (!isCurrent() || !result) {
        return null
      }
      if (result.failure) {
        const failurePhase = delivery ? 'voice-send-error' : 'error'
        commit({ ...stateRef.current, ...recorderFailure(failurePhase, result.failure) })
        return null
      }
      retainedCaptureRef.current = null
      commit(INITIAL_VOICE_RECORDER_STATE)
      return result.attachment
    },
    [commit, stopRecorderAndCollect]
  )

  const finishForTranscription = useCallback(
    async (locale?: string): Promise<string | null> => {
      const generation = generationRef.current
      const phase = stateRef.current.phase
      const collected =
        phase === 'recording'
          ? await stopRecorderAndCollect()
          : phase === 'review' || phase === 'transcription-error'
            ? retainedCaptureRef.current
            : null
      if (generation !== generationRef.current || !collected) {
        return null
      }
      const { blob, durationMs, waveform } = collected
      if (blob.size === 0) {
        commit({ ...INITIAL_VOICE_RECORDER_STATE, phase: 'error' })
        return null
      }
      retainedCaptureRef.current = collected
      commit({ phase: 'transcribing', durationMs, waveformSamples: waveform, error: null })
      try {
        const result = await transcribeAudioBlob(blob, locale)
        if (generation !== generationRef.current) {
          return null
        }
        if (result.ok) {
          retainedCaptureRef.current = null
          commit(INITIAL_VOICE_RECORDER_STATE)
          return result.text
        }
        commit({
          ...stateRef.current,
          ...recorderFailure('transcription-error', voiceFailureFromResult(result))
        })
        return null
      } catch (error) {
        if (generation === generationRef.current) {
          commit({
            ...stateRef.current,
            ...recorderFailure(
              'transcription-error',
              voiceFailureFromError(error, 'Could not transcribe this recording. Try again.')
            )
          })
        }
        return null
      }
    },
    [commit, stopRecorderAndCollect]
  )

  useLayoutEffect(() => {
    // A chat switch or a disabled recipient also invalidates any pending permission or transcript.
    if (stateRef.current.phase !== 'idle') {
      commit(INITIAL_VOICE_RECORDER_STATE)
    }
    return disposeRecording
  }, [commit, disabled, disposeRecording, scopeKey])

  return { state, readLevel, start, cancel, finishForVoiceMessage, finishForTranscription }
}
