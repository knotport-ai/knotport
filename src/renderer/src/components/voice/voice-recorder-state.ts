import type { VoiceFailure } from './voice-failure'

export type VoiceRecorderPhase =
  | 'idle'
  | 'recording'
  | 'stopping'
  | 'review'
  | 'transcribing'
  | 'transcription-error'
  | 'voice-send-error'
  | 'error'

export type VoiceRecorderState = {
  phase: VoiceRecorderPhase
  durationMs: number
  waveformSamples: readonly number[]
  error: string | null
  /** What the failure asks of the user; absent reads as generic. */
  failure?: VoiceFailure['kind']
  departing?: VoiceRecorderState
}

export const INITIAL_VOICE_RECORDER_STATE: VoiceRecorderState = {
  phase: 'idle',
  durationMs: 0,
  waveformSamples: [],
  error: null
}

export const recorderFailure = (
  phase: VoiceRecorderPhase,
  { kind, message }: VoiceFailure
): Pick<VoiceRecorderState, 'phase' | 'error' | 'failure'> => ({
  phase,
  error: message,
  failure: kind
})
