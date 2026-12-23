import { describe, expect, it } from 'vitest'
import { classifyVoiceFailure, voiceFailureNeedsSetup } from './voice-transcription-failure'

describe('classifyVoiceFailure', () => {
  it.each([
    [{ code: 'dictation_disabled', message: 'Siri 与听写已停用' }, 'dictation_disabled'],
    [{ code: 'failed', message: 'Siri and Dictation are disabled' }, 'dictation_disabled'],
    [{ code: 'permission_denied', message: '' }, 'speech_permission_denied'],
    [{ message: 'Allow Speech Recognition: permission was denied.' }, 'speech_permission_denied'],
    [
      { message: 'Microphone access not granted. In System Settings > Privacy & Security' },
      'microphone_permission_denied'
    ],
    [{ code: 'no_speech', message: 'No audio was recorded.' }, 'no_speech_detected'],
    [{ message: 'No recognizable speech was found in this recording.' }, 'no_speech_detected'],
    [{ code: 'unavailable', message: 'The helper is missing.' }, 'engine_unavailable'],
    [{ code: 'unsupported_platform', message: '' }, 'engine_unavailable'],
    [{ code: 'audio_unreadable', message: '' }, 'audio_unreadable'],
    [{ code: 'failed', message: 'Invalid audio payload.' }, 'audio_unreadable'],
    [{ code: 'failed', message: 'The recording is damaged.' }, 'audio_unreadable'],
    [{ code: 'timeout', message: 'Speech Recognition timed out. Try again.' }, 'generic'],
    [{ code: 'failed', message: 'The disk is full.' }, 'generic'],
    [{ message: 'EACCES: permission denied, open audio.wav' }, 'generic'],
    [{}, 'generic']
  ] as const)('reads %j as %s', (failure, kind) => {
    expect(classifyVoiceFailure(failure)).toBe(kind)
  })

  it('asks for setup only where another try alone cannot work', () => {
    expect(voiceFailureNeedsSetup('dictation_disabled')).toBe(true)
    expect(voiceFailureNeedsSetup('speech_permission_denied')).toBe(true)
    expect(voiceFailureNeedsSetup('no_speech_detected')).toBe(false)
    expect(voiceFailureNeedsSetup('generic')).toBe(false)
  })
})
