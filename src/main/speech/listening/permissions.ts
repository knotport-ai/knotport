import type { ListeningEvent } from '../../../shared/speech/listening-protocol'

export const microphoneGuidance =
  'Allow this app in System Settings → Privacy & Security → Microphone, then restart Listening.'

export function captureFailure(detail: string): Extract<ListeningEvent, { message: string }> {
  if (detail.includes('Microphone permission required')) {
    return { kind: 'error', message: microphoneGuidance, settings: 'microphone' }
  }
  if (/Target exited|exactly one running|Cannot isolate|Unsafe tap/.test(detail)) {
    return { kind: 'error', message: 'Listening stopped. Select one running instance of the app.' }
  }
  if (!detail.includes('AudioPermissionError')) {
    return {
      kind: 'error',
      message: 'Audio capture failed. Check the audio device and restart Listening.'
    }
  }
  return {
    kind: 'error',
    message:
      'Could not start audio capture. Check Screen & System Audio Recording access, then restart Listening.',
    settings: 'screen'
  }
}
