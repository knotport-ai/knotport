import type { VoiceTranscriptionErrorCode } from './voice-transcription-types'

/** What a failed voice message or recording asks of the user. */
export type VoiceFailureKind =
  | 'dictation_disabled'
  | 'speech_permission_denied'
  | 'microphone_permission_denied'
  | 'no_speech_detected'
  | 'audio_unreadable'
  /** No speech engine can run here until one is chosen in Settings → Voice. */
  | 'engine_unavailable'
  | 'generic'

const KIND_BY_CODE: Partial<Record<VoiceTranscriptionErrorCode, VoiceFailureKind>> = {
  dictation_disabled: 'dictation_disabled',
  permission_denied: 'speech_permission_denied',
  no_speech: 'no_speech_detected',
  audio_unreadable: 'audio_unreadable',
  unavailable: 'engine_unavailable',
  unsupported_platform: 'engine_unavailable'
}

/** Reads the code first; the text covers failures that arrive without a specific one. */
export function classifyVoiceFailure(failure: {
  code?: VoiceTranscriptionErrorCode
  message?: string
}): VoiceFailureKind {
  const byCode = failure.code && KIND_BY_CODE[failure.code]
  if (byCode) {
    return byCode
  }
  const message = failure.message ?? ''
  if (/\bdictation (?:is|are) (?:disabled|turned off)\b/i.test(message)) {
    return 'dictation_disabled'
  }
  if (/\bno (?:recognizable )?speech\b/i.test(message)) {
    return 'no_speech_detected'
  }
  if (/\binvalid audio\b|\b(?:audio|recording)\b.*\b(?:damaged|corrupt(?:ed)?)\b/i.test(message)) {
    return 'audio_unreadable'
  }
  if (/denied|not (?:authorized|granted|allowed)|permission/i.test(message)) {
    if (/microphone/i.test(message)) {
      return 'microphone_permission_denied'
    }
    if (/speech recognition/i.test(message)) {
      return 'speech_permission_denied'
    }
  }
  return 'generic'
}

/** Trying again fails the same way until macOS settings or the speech engine change. */
export function voiceFailureNeedsSetup(kind: VoiceFailureKind): boolean {
  return (
    kind === 'dictation_disabled' ||
    kind === 'speech_permission_denied' ||
    kind === 'engine_unavailable'
  )
}
