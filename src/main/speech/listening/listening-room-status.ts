import type { ListeningEvent } from '../../../shared/speech/listening-protocol'

export function listeningRoomStatus(permissionDenied: boolean): ListeningEvent {
  return permissionDenied
    ? {
        kind: 'status',
        message: 'Room microphone on. System audio access denied.',
        settings: 'screen'
      }
    : { kind: 'status', message: 'Room microphone on. Waiting for system audio…' }
}
