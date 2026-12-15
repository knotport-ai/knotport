export const frameSize = 512
export const speechAckBatch = 16

export type ListeningFrame =
  | { kind: 'frame'; track: 'app' | 'mic'; data: Float32Array }
  | { kind: 'reset' }

export type ListeningUtterance = {
  kind: 'utterance'
  segment: number
  revision: number
  final: boolean
  speaker: 'remote' | 'local-mic' | 'unassigned'
  /** Clean room channel with no identified speaker. Overlapping audio never gets this flag. */
  roomMic?: true
  text: string
}
export type SpeechResult =
  | { kind: 'ready' | 'decoding' | 'processed' }
  | (ListeningUtterance & { epoch: number })

export type ListeningProgress = {
  kind: 'progress'
  stage: 'checking' | 'downloading' | 'starting'
  bytes: number
  total: number
}

export type ListeningEvent =
  | ListeningUtterance
  | ListeningProgress
  | { kind: 'level'; level: number; hearing: boolean }
  | { kind: 'live' | 'waiting' }
  | { kind: 'error' | 'status'; message: string; settings?: 'microphone' | 'screen' }
