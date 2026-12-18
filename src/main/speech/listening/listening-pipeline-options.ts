import type { ChildProcess } from 'node:child_process'
import { speechAckBatch, type ListeningEvent } from '../../../shared/speech/listening-protocol'

export type Options = {
  runtime: string
  cache: string
  bundle: string
  mic: boolean
  emit: (run: string, event: ListeningEvent) => void
  openCapture?: () => ChildProcess
  openSpeech?: () => ChildProcess
}

export const speechWindow = 8 * speechAckBatch
