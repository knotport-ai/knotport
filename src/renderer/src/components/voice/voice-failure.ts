import { translate } from '@/i18n/i18n'
import {
  classifyVoiceFailure,
  type VoiceFailureKind
} from '../../../../shared/speech/voice-transcription-failure'

export type VoiceFailure = { kind: VoiceFailureKind; message: string }

export function voiceFailureFromResult(
  result: Parameters<typeof classifyVoiceFailure>[0] & { message: string }
): VoiceFailure {
  return { kind: classifyVoiceFailure(result), message: result.message }
}

export function voiceFailureFromError(error: unknown, fallback: string): VoiceFailure {
  return voiceFailureFromResult({
    message: error instanceof Error && error.message ? error.message : fallback
  })
}

/** The few words shown beside Retry; `voiceFailureDetail` holds the rest. */
export function voiceFailureTitle(kind: VoiceFailureKind): string {
  switch (kind) {
    case 'dictation_disabled':
      return translate('voice.recovery.dictationOff', 'Dictation is off')
    case 'speech_permission_denied':
      return translate('voice.recovery.speechBlocked', 'Speech access blocked')
    case 'microphone_permission_denied':
      return translate('voice.recovery.microphoneBlocked', 'Microphone blocked')
    case 'no_speech_detected':
      return translate('voice.recovery.noSpeechDetected', 'No speech detected')
    case 'audio_unreadable':
      return translate('voice.recovery.audioUnreadable', 'Audio could not be read')
    case 'engine_unavailable':
      return translate('voice.recovery.engineUnavailable', 'Speech model needed')
    case 'generic':
      return translate('voice.recovery.transcriptionFailed', 'Could not transcribe')
  }
}

/** Says what to do about it; other failures keep the engine's own detail. */
export function voiceFailureDetail({ kind, message }: VoiceFailure): string {
  switch (kind) {
    case 'dictation_disabled':
      return translate(
        'voice.recovery.dictationDisabled',
        'macOS Dictation is turned off. Turn it on in System Settings, or use an on-device speech model.'
      )
    case 'speech_permission_denied':
      return translate(
        'voice.recovery.speechPermissionDenied',
        'Knotport isn’t allowed to use Speech Recognition. Allow it in System Settings, or use an on-device speech model.'
      )
    case 'microphone_permission_denied':
      return translate(
        'voice.recovery.microphonePermissionDenied',
        'Knotport isn’t allowed to use your microphone. Allow it in System Settings, then try again.'
      )
    case 'no_speech_detected':
    case 'audio_unreadable':
    case 'engine_unavailable':
    case 'generic':
      return message
  }
}
