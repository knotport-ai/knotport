export type VoiceTranscriptionErrorCode =
  | 'permission_denied'
  /** macOS has both Siri and Dictation off, so Apple Speech refuses every request. */
  | 'dictation_disabled'
  | 'timeout'
  | 'unavailable'
  | 'no_speech'
  | 'unsupported_platform'
  | 'audio_unreadable'
  | 'failed'

export type VoiceTranscriptionEngine = 'macos-native' | 'whisper-local' | 'cloud'

export type VoiceTranscribeAudioInput = {
  /** Base64-encoded audio bytes (16kHz mono PCM WAV preferred for SFSpeechRecognizer compatibility). */
  audioBase64: string
  /** MIME type of the encoded audio bytes, e.g. 'audio/wav' or 'audio/mp4'. */
  mimeType?: string
  /** Optional BCP-47 locale override (e.g. 'en-US', 'zh-CN'). */
  locale?: string
}

export type VoiceTranscribeAudioResult =
  | {
      ok: true
      text: string
      engine: VoiceTranscriptionEngine
      detectedLocale?: string
    }
  | {
      ok: false
      code: VoiceTranscriptionErrorCode
      message: string
    }

export type VoiceCapabilities = {
  platform: string
  nativeSpeechSupported: boolean
  configuredSttReady: boolean
  zeroConfigAvailable: boolean
  defaultEngine: VoiceTranscriptionEngine | 'none'
}
