import { parentPort } from 'node:worker_threads'
import { installWorkerSendLedger } from '../../../worker-threads/worker-send-ledger'
import { Cycle } from './graph'
import { Kernel, ewma } from './kernel'
import type { Request, Answer } from './protocol'

let kernel: Kernel | undefined
function run({ id, action, now }: Request): Answer {
  try {
    if (action.verb === 'load') {
      if (action.history) {
        const estimate = action.history.reduce(ewma, action.history[0] ?? 300000)
        for (const task of action.tasks) {
          const duration = task.scan ? task.estimateMs : estimate
          task.estimateMs = task.startedAt
            ? Math.max(duration, now - task.startedAt + 15000)
            : duration
        }
      }
      kernel = new Kernel(action.tasks, action.pool)
    }
    if (!kernel) {
      throw new Error('Missing schedule')
    }
    const rejected =
      action.verb === 'load' || action.verb === 'tick' ? undefined : kernel.apply(action, now)
    if (rejected) {
      return { id, ok: true, rows: [], revision: kernel.revision, rejected }
    }
    return { id, ok: true, ...kernel.plan(now) }
  } catch (error) {
    return {
      id,
      ok: false,
      error: String(error),
      witness: error instanceof Cycle ? error.witness : undefined
    }
  }
}
if (parentPort) {
  installWorkerSendLedger('knotport-scheduler')
  const port = parentPort
  port.on('message', (request: Request) => {
    const result = run(request)
    if (!result.ok || request.action.verb === 'load' || result.rejected) {
      port.postMessage(result)
      return
    }
    const timings = new Float64Array(result.rows.length * 4)
    let offset = 0
    for (const row of result.rows) {
      timings[offset++] = row.startMs ?? -1
      timings[offset++] = row.finishMs ?? -1
      timings[offset++] = Number(row.ready)
      timings[offset++] = row.effectivePriority
    }
    port.postMessage({ id: result.id, ok: true, revision: result.revision, timings }, [
      timings.buffer
    ])
  })
}
