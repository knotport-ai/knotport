import { ipcMain, type IpcMainEvent } from 'electron'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { Store } from '../persistence/loading-store/store'
import type { CommitMessageAgentEnvironmentResolvers } from '../text-generation/execution/commit-message-agent-environment'
import { ensureSpeechServiceFactories } from '../speech/speech-runtime-service'
import { registerLazyIpcHandleGroup } from './lazy-ipc-handle-group'

export const SPEECH_IPC_CHANNELS = [
  'listening:sources',
  'listening:start',
  'listening:command',
  'listening:models',
  'listening:widget',
  'listening:transcript',
  'listening:suggest',
  'listening:cancel',
  'speech:cleanUpDictation',
  'speech:cancelDictationCleanup',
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
  'speech:startDictation',
  'speech:feedAudio',
  'speech:stopDictation',
  'speech:cancelDictation',
  'voice:transcribeAudio',
  'voice:getCapabilities'
] as const

export function registerLazySpeechHandlers(
  store: Store,
  runtime: KnotportRuntimeService,
  agentEnvResolvers?: CommitMessageAgentEnvironmentResolvers
): void {
  let audioPortHandler: ((event: IpcMainEvent, sessionId: string) => void) | null = null
  const pendingAudioPortEvents: { event: IpcMainEvent; sessionId: string }[] = []

  ipcMain.on('speech:audioPort', (event, sessionId: string) => {
    if (audioPortHandler) {
      audioPortHandler(event, sessionId)
      return
    }
    pendingAudioPortEvents.push({ event, sessionId })
  })

  registerLazyIpcHandleGroup(SPEECH_IPC_CHANNELS, async (ipc) => {
    const [, { registerSpeechHandlers }, { getVoiceCapabilities, transcribeRecordedAudio }] =
      await Promise.all([
        ensureSpeechServiceFactories(),
        import('./speech'),
        import('../speech/voice-message-transcription')
      ])
    const { registerListeningHandlers } = await import('./listening')
    registerListeningHandlers(ipc, store, runtime, agentEnvResolvers)
    ipc.handle('voice:getCapabilities', () => getVoiceCapabilities(store))
    ipc.handle('voice:transcribeAudio', (_event, input) => transcribeRecordedAudio(store, input))
    audioPortHandler = registerSpeechHandlers(store, agentEnvResolvers, ipc, {
      attachAudioPortListener: false
    })
    for (const queued of pendingAudioPortEvents.splice(0)) {
      audioPortHandler(queued.event, queued.sessionId)
    }
  })
}
