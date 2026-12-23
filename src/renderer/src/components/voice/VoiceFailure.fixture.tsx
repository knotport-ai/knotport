import { TooltipProvider } from '@/components/ui/tooltip'
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { SpeechModelManifest, SpeechModelStatus } from '../../../../shared/speech/speech-types'
import type { VoiceTranscriptionErrorCode } from '../../../../shared/speech/voice-transcription-types'
import type { VoiceFailureKind } from '../../../../shared/speech/voice-transcription-failure'
import {
  NativeChatComposerCard,
  NativeChatComposerColumn
} from '../native-chat/composer/editor/NativeChatComposerCard'
import type { VoiceRecorderState } from './voice-recorder-state'
import { VoiceMessageBubble } from './VoiceMessageBubble'
import { VoiceRecordingRail } from './VoiceRecordingRail'

const model: SpeechModelManifest = {
  id: 'whisper-tiny',
  label: 'Whisper Tiny',
  type: 'whisper',
  provider: 'local',
  language: 'multilingual',
  languages: ['en'],
  sizeBytes: 44_000_000,
  sampleRate: 16_000,
  streaming: false
}

/** The recommended download on most Macs, and a longer label than Whisper's. */
const parakeet: SpeechModelManifest = {
  ...model,
  id: 'parakeet-tdt-0.6b-v3-int8',
  label: 'Parakeet TDT v3',
  sizeBytes: 740_000_000
}

function stubSpeech(
  status: SpeechModelStatus,
  code: VoiceTranscriptionErrorCode,
  offered = model
): void {
  Object.assign(window.api, {
    platform: { get: () => ({ platform: 'darwin' }) },
    voiceTranscribeAudio: async () => ({ ok: false, code, message: 'The recording is damaged.' }),
    speech: {
      getCatalog: async () => [offered],
      getModelStates: async () => [{ id: offered.id, status, progress: 0.42 }],
      onDownloadProgress: () => () => {}
    }
  })
}

function bubble(
  status: SpeechModelStatus,
  code: VoiceTranscriptionErrorCode,
  variant: 'own' | 'peer' = 'peer',
  offered = model
) {
  return defineFixture({
    width: 300,
    setup: () => stubSpeech(status, code, offered),
    render: () => (
      <VoiceMessageBubble
        variant={variant}
        messageId={`${status}-${code}`}
        voice={{
          id: 'voice',
          kind: 'voice',
          mimeType: 'audio/wav',
          dataUrl:
            'data:audio/wav;base64,UklGRjQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YRAAAAAAAAAAAAAAAAAAAAAAAAAA',
          durationMs: 4_000,
          waveform: [0.2, 0.6, 0.4, 0.8, 0.3],
          transcript: null
        }}
      />
    ),
    interact: (frame) =>
      frame.querySelector<HTMLButtonElement>('[data-voice-transcribe-toggle]')?.click()
  })
}

function rail(width: number, failure: VoiceFailureKind, phase: VoiceRecorderState['phase']) {
  return defineFixture({
    width,
    setup: () => stubSpeech('not-downloaded', 'dictation_disabled'),
    render: () => (
      <TooltipProvider>
        <NativeChatComposerColumn docked={false}>
          <NativeChatComposerCard voiceActive>
            <VoiceRecordingRail
              state={{
                phase,
                durationMs: 4_000,
                waveformSamples: [],
                error: 'Could not send the voice message. Try again.',
                failure
              }}
              readLevel={() => null}
              onCancel={() => {}}
              onTranscribe={() => {}}
              onRetry={() => {}}
            />
            {/* The hidden draft and its toolbar set the composer's height under the rail. */}
            <div inert className="voice-recording-draft h-20" />
          </NativeChatComposerCard>
        </NativeChatComposerColumn>
      </TooltipProvider>
    )
  })
}

export const bubbleDictationOffInstalled = bubble('ready', 'dictation_disabled')
export const bubbleDictationOffOwn = bubble('ready', 'dictation_disabled', 'own')
export const bubbleDownloading = bubble('downloading', 'dictation_disabled')
export const bubbleDictationOffDownload = bubble('not-downloaded', 'dictation_disabled')
export const bubbleDictationOffLongModel = bubble(
  'not-downloaded',
  'dictation_disabled',
  'peer',
  parakeet
)
export const bubbleSpeechDenied = bubble('ready', 'permission_denied')
export const bubbleNoSpeech = bubble('ready', 'no_speech')
export const bubbleAudioUnreadable = bubble('ready', 'failed')
export const composerDictationOff = rail(720, 'dictation_disabled', 'transcription-error')
export const composerDictationOffMedium = rail(560, 'dictation_disabled', 'transcription-error')
export const composerDictationOffNarrow = rail(360, 'dictation_disabled', 'transcription-error')
export const composerMicrophoneDenied = rail(720, 'microphone_permission_denied', 'error')
export const composerFailed = rail(720, 'generic', 'voice-send-error')
