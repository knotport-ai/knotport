import type { MessagePortMain } from 'electron'
import { SPEECH_MODEL_CATALOG } from './model-catalog'
import { getSupportedSpeechModels } from './speech-platform-support'

export function checkListeningInput(
  sessionId: string,
  modelId: string,
  currentOwner: string | undefined,
  audioPort: MessagePortMain | undefined
): void {
  if (
    sessionId.startsWith('listening-') &&
    !getSupportedSpeechModels(SPEECH_MODEL_CATALOG).some(
      (model) => model.id === modelId && model.provider === 'local'
    )
  ) {
    audioPort?.close()
    throw new Error('Listening requires on-device speech recognition')
  }
  if (
    currentOwner &&
    (currentOwner.includes(':listening-') || sessionId.startsWith('listening-'))
  ) {
    audioPort?.close()
    throw new Error('Speech input is already in use')
  }
}
