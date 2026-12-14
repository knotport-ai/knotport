import type { PiRpcSessionDeps } from './rpc-session-contracts'
import type { JsonlRpcTimelineLane } from '../../jsonl-rpc/timeline-lane'
export async function drainPiTimeline(
  lane: JsonlRpcTimelineLane,
  logger: PiRpcSessionDeps['logger'],
  sessionId: string,
  unbind: () => void
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    lane.drained(),
    new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        logger.warn('Pi final timeline did not drain before exit publication', {
          scope: 'pi-exit-drain',
          sessionId: sessionId
        })
        resolve()
      }, 2_000)
      timer.unref()
    })
  ]).finally(() => {
    clearTimeout(timer)
    // Final transfer must not treat an already received backlog as startup work.
    unbind()
  })
}
