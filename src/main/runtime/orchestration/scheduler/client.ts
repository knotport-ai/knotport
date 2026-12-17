import { spawnWorkerThread } from '../../../worker-threads/worker-thread-spawn'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../../worker-threads/worker-thread-entry-path'
import { WorkerThreadRequestQueue } from '../../../worker-threads/worker-thread-request-queue'
import type { WorkerThreadFactory } from '../../../worker-threads/worker-thread-transport'
import type { Request, Answer, WireAnswer } from './protocol'

function spawnScheduler() {
  return spawnWorkerThread(
    resolveWorkerThreadEntryPath(currentWorkerEntryLayout(__dirname), 'scheduler-entry.js'),
    { name: 'knotport-scheduler' }
  )
}

export class SchedulerClient {
  private queue: WorkerThreadRequestQueue<Request, WireAnswer>
  constructor(factory: WorkerThreadFactory = spawnScheduler) {
    this.queue = new WorkerThreadRequestQueue({
      factory,
      idleTeardownMs: 60000,
      maxConsecutiveDeaths: 2,
      createUnavailableError: (message) => new Error(message),
      describeTimeout: (ms) => `Scheduler timed out after ${ms}ms`,
      describeExit: (code) => `Scheduler exited with ${code}`,
      describeCrashLoop: (error) => `Scheduler crashed repeatedly ${error}`,
      onUnavailable: (error) => console.error('Scheduler unavailable', error)
    })
  }
  private graph: { key: string; conflicts: string[] }[] = []
  async send(action: Request['action'], now = Date.now()): Promise<Answer> {
    const result = await this.queue.dispatch((id) => ({ id, action, now }), 10000)
    if ('timings' in result) {
      const { id, revision, timings } = result
      if (timings.length !== this.graph.length * 4) {
        throw new Error('Schedule graph changed')
      }
      const rows = this.graph.map(({ key, conflicts }, i) => {
        const start = timings[4 * i],
          finish = timings[4 * i + 1]
        return {
          key,
          conflicts,
          startMs: start < 0 ? null : start,
          finishMs: finish < 0 ? null : finish,
          ready: Boolean(timings[4 * i + 2]),
          effectivePriority: timings[4 * i + 3]
        }
      })
      return { id, ok: true, revision, rows }
    }
    if (result.ok && action.verb === 'load') {
      this.graph = result.rows
    }
    return result
  }
  dispose() {
    this.queue.dispose()
  }
}
