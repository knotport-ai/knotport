import { startSpan } from '../../observability/tracer'
import type { ListeningStage, ListeningDecision } from '../../../shared/speech/listening'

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
  | 'preview'
  | 'preview-drop'
  | 'idempotency-hit'
  | 'evaluator'
  | 'confirmed'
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
  mode?: 'warm' | 'cold'
  cadenceMs?: number
  finalToDispatchMs?: number
  action?: ListeningDecision['action']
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
        ...Object.fromEntries(
          Object.entries(metrics).filter(
            ([key, value]) =>
              (['overlap', 'queueMs', 'bytes', 'cadenceMs', 'finalToDispatchMs'].includes(key) &&
                typeof value === 'number' &&
                Number.isFinite(value)) ||
              (key === 'mode' && (value === 'cold' || value === 'warm')) ||
              (key === 'gate' &&
                typeof value === 'string' &&
                [
                  'echo',
                  'overlap',
                  'clean',
                  'isolated',
                  'stop',
                  'pause',
                  'control',
                  'renderer',
                  'timeout',
                  'duplicate'
                ].includes(value)) ||
              (key === 'action' &&
                typeof value === 'string' &&
                [
                  'timeout',
                  'canceled',
                  'superseded',
                  'wait',
                  'ignore',
                  'answer',
                  'clarify',
                  'propose',
                  'refine',
                  'cancel-proposal'
                ].includes(value))
          )
        )
      }
    }).end()
  }
}
