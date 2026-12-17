import { startSpan } from '../../observability/tracer'
import type { ListeningStage } from '../../../shared/speech/listening'

let sequence = 0
type Stage =
  | ListeningStage
  | 'preparing'
  | 'speech-ready'
  | 'final'
  | 'dispatch'
  | 'runner-ready'
  | 'first-output'
  | 'parsed'
  | 'append'
  | 'abort'
type Metrics = {
  gate?:
    | 'echo'
    | 'overlap'
    | 'clean'
    | 'isolated'
    | 'stop'
    | 'pause'
    | 'control'
    | 'renderer'
    | 'timeout'
    | 'duplicate'
  overlap?: number
  queueMs?: number
  bytes?: number
  action?: 'create' | 'update' | 'skip' | 'unavailable' | 'timeout' | 'canceled' | 'superseded'
}

/** Process-local correlation only. Never pass application objects or exception text. */
export function listeningTrace() {
  const run = ++sequence
  const start = performance.now()
  let seq = 0
  return (stage: Stage, metrics: Metrics = {}): void => {
    startSpan('listening.stage', {
      attributes: {
        run,
        seq: ++seq,
        elapsedMs: Math.round(performance.now() - start),
        stage,
        ...metrics
      }
    }).end()
  }
}
