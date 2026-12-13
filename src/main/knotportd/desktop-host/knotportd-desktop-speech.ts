// Voice settings and recorded-audio transcription for the local Tauri window from Electron's own
// speech handlers. Live dictation already streams through `speech.dictation.*`, so its channels
// stay unserved here.
import type { Store } from '../../persistence/loading-store/store'
import type { DesktopIpcHost } from './desktop-ipc-host'

const SPEECH_SETTINGS_CHANNELS: ReadonlySet<string> = new Set([
  'speech:getCatalog',
  'speech:getModelStates',
  'speech:getOpenAiApiKeyStatus',
  'speech:saveOpenAiApiKey',
  'speech:clearOpenAiApiKey',
  'speech:getOpenAiCompatibleProvider',
  'speech:saveOpenAiCompatibleProvider',
  'speech:clearOpenAiCompatibleProvider',
  'speech:downloadModel',
  'speech:cancelDownload',
  'speech:deleteModel',
  'speech:cleanUpDictation',
  'speech:cancelDictationCleanup',
  'voice:transcribeAudio',
  'voice:getCapabilities'
])

export function registerDesktopSpeechChannels(host: DesktopIpcHost, store: Store): void {
  host.handleLazy([...SPEECH_SETTINGS_CHANNELS], async (ipc) => {
    const [{ registerSpeechHandlers }, { getVoiceCapabilities, transcribeRecordedAudio }] =
      await Promise.all([
        import('../../ipc/speech'),
        import('../../speech/voice-message-transcription')
      ])
    ipc.handle('voice:getCapabilities', () => getVoiceCapabilities(store))
    ipc.handle('voice:transcribeAudio', (_event, input) => transcribeRecordedAudio(store, input))
    registerSpeechHandlers(
      store,
      undefined,
      {
        handle: (channel, listener) => {
          if (SPEECH_SETTINGS_CHANNELS.has(channel)) {
            ipc.handle(channel, listener)
          }
        }
      },
      { attachAudioPortListener: false }
    )
  })
}
