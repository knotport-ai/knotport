import { PoolClosed } from './worker-pool-lifetime'
export { PoolClosed } from './worker-pool-lifetime'
import { WorkerCapacityDependencies } from './worker-capacity-dependencies'
import { OrchestrationError } from '../../orchestration-error'

export type OpenAgentWorker = {
  id: string
  agent: string
  starting: boolean
  parent?: string
  heavy?: boolean
}
type Timer = { cancel: () => void }
type Deps = {
  openWorkers: () => Promise<OpenAgentWorker[]>
  hostCap: () => number
  cap: () => number
  setTimer: (run: () => void, delay: number) => Timer
  /** True while an update is about to exit: starts stay queued, and the poll admits them afterwards. */
  held?: () => boolean
}
type Waiter = {
  agent: string
  id: string
  queued?: () => void
  finish: (error?: unknown) => void
}
export const WORKER_AGENT_SLOT_POLL_MS = 5000
const failedRead = () =>
  new OrchestrationError(
    'worker_capacity_unavailable',
    'Worker capacity could not be verified. Retry the start.'
  )

/** All starts compete in insertion order. One read in flight, one synchronous reservation pass.
 * Reconcile transitions on a later turn so trigger callbacks never reenter a transaction. */
export class WorkerAgentSlots {
  private readonly queue = new Map<string, Waiter>()
  private active = new Map<string, OpenAgentWorker>()
  private readonly moving = new Map<string, string>()
  private poll?: Timer
  private refreshing?: Promise<void>
  private requested = false
  private changes?: Set<string | null>
  private disposed = false
  private readonly deps: Deps
  constructor(deps: Deps) {
    this.deps = deps
  }

  get closed() {
    return this.disposed
  }
  get queueDepth() {
    return this.queue.size
  }
  position(agent: string, id: string) {
    let count = 0
    for (const waiter of this.queue.values()) {
      if (waiter.agent === agent) {
        count++
      }
      if (waiter.id === id) {
        return count
      }
    }
    return 0
  }
  running(agent: string) {
    let count = 0
    for (const worker of this.active.values()) {
      if (worker.agent === agent) {
        count++
      }
    }
    return count
  }
  usage(agents: string[]) {
    return agents.map((name) => ({ name, running: this.running(name) }))
  }
  /** Admitted workers per agent, as of the last refresh. */
  occupancy() {
    const agents = new Map<string, number>()
    for (const { agent } of this.active.values()) {
      agents.set(agent, (agents.get(agent) ?? 0) + 1)
    }
    return { active: this.active.size, agents }
  }

  wait(agent: string, id: string, signal: AbortSignal, queued?: () => void): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new PoolClosed())
    }
    if (signal.aborted) {
      return Promise.reject(signal.reason)
    }
    if (this.queue.has(id) || this.active.has(id)) {
      return Promise.reject(new Error('Duplicate worker start'))
    }
    return new Promise((resolve, reject) => {
      const abort = () => finish(signal.reason ?? new Error('Worker start aborted'))
      const finish = (error?: unknown) => {
        signal.removeEventListener('abort', abort)
        this.queue.delete(id)
        if (!this.queue.size) {
          this.cancelPoll()
        }
        if (error) {
          reject(error)
        } else {
          resolve()
        }
      }
      signal.addEventListener('abort', abort, { once: true })
      this.queue.set(id, { agent, id, queued, finish })
      this.pump()
    })
  }

  private cancelPoll() {
    this.poll?.cancel()
    this.poll = undefined
  }
  invalidate(id?: string | null) {
    this.changes?.add(id ?? null)
    this.pump()
  }

  pump() {
    if (this.disposed) {
      return
    }
    this.requested = true
    if (!this.refreshing) {
      void this.refresh().catch(() => {
        /* The pass rejects affected starts. */
      })
    }
  }
  refresh(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new PoolClosed())
    }
    if (!this.refreshing) {
      this.requested = true
      this.refreshing = Promise.resolve()
        .then(() => this.reconcile())
        .finally(() => {
          this.refreshing = undefined
          if (this.disposed) {
            return
          }
          if (this.requested && this.queue.size) {
            this.pump()
          }
          if (this.queue.size && !this.poll) {
            this.poll = this.deps.setTimer(() => {
              this.poll = undefined
              this.pump()
            }, WORKER_AGENT_SLOT_POLL_MS)
          }
        })
    }
    return this.refreshing
  }

  // New waiters get their own pass. Only an edit to the covered prefix, occupied
  // capacity or shared tier inputs can make this particular read unsafe to use.
  private async snapshot(batch: Waiter[]) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (this.disposed) {
        throw new PoolClosed()
      }
      this.requested = false
      const changes = (this.changes = new Set<string | null>())
      const rows = await this.deps.openWorkers()
      if (this.disposed) {
        throw new PoolClosed()
      }
      if (
        changes.has(null) ||
        batch.some((w) => changes.has(w.id)) ||
        rows.some((row) => !row.starting && changes.has(row.id)) ||
        [...this.active.keys()].some((id) => changes.has(id))
      ) {
        continue
      }
      this.admitBatch(batch, rows)
      return
    }
    throw failedRead()
  }

  private async reconcile() {
    const batch = [...this.queue.values()]
    try {
      await this.snapshot(batch)
    } catch (error) {
      this.requested = false
      for (const waiter of batch) {
        if (this.queue.get(waiter.id) === waiter) {
          waiter.finish(this.disposed ? new PoolClosed() : failedRead())
        }
      }
      throw error
    } finally {
      this.changes = undefined
      const covered = new Set(batch)
      if ([...this.queue.values()].some((w) => !covered.has(w))) {
        this.requested = true
      }
    }
  }

  private admitBatch(batch: Waiter[], rows: OpenAgentWorker[]) {
    const open = new Map(rows.map((row) => [row.id, row]))
    // Reclassification changes future admissions. Already running work drains normally.
    this.active = new Map(
      rows.filter((w) => !w.starting || this.active.has(w.id)).map((w) => [w.id, w])
    )
    const dependencies = new WorkerCapacityDependencies(
      this.active,
      open,
      this.deps.hostCap(),
      this.deps.cap()
    )
    const held = this.deps.held?.() === true
    for (const waiter of batch) {
      if (this.queue.get(waiter.id) !== waiter) {
        continue
      }
      const row = open.get(waiter.id)
      if (!row || !row.starting || row.agent !== waiter.agent) {
        waiter.finish(failedRead())
        continue
      }
      if (!held && this.available(row)) {
        this.active.set(row.id, row)
        waiter.finish()
      } else if (!held && dependencies.wouldDeadlock(row)) {
        waiter.finish(
          new OrchestrationError(
            'worker_capacity_dependency',
            'The helper would create a circular wait for worker capacity. Finish other work or increase available capacity.'
          )
        )
      } else {
        const notify = waiter.queued
        waiter.queued = undefined
        try {
          notify?.()
        } catch (error) {
          waiter.finish(error ?? failedRead())
        }
      }
    }
  }

  private accountUsage(agent: string) {
    let count = this.running(agent)
    for (const source of this.moving.values()) {
      if (source === agent) {
        count++
      }
    }
    return count
  }
  private available(row: OpenAgentWorker) {
    return (
      this.active.size < this.deps.hostCap() &&
      this.accountUsage(row.agent) < this.deps.cap() &&
      (!row.heavy || ![...this.active.values()].some((worker) => worker.heavy))
    )
  }

  /** Hold the source account for rollback, without taking a second host slot. */
  reserveTransfer(ids: readonly string[], from: string, target: string, persist: () => boolean) {
    if (this.disposed || !ids.length || this.accountUsage(target) + ids.length > this.deps.cap()) {
      return
    }
    for (const id of ids) {
      const row = this.active.get(id)
      if (!row || this.moving.has(id) || (row.agent && row.agent !== from)) {
        return
      }
    }
    if (!persist()) {
      return
    }
    for (const id of ids) {
      const row = this.active.get(id)!
      this.moving.set(id, row.agent)
      this.active.set(id, { ...row, agent: target })
    }
    return (keepDestination: boolean) => {
      for (const id of ids) {
        const row = this.active.get(id)
        const source = this.moving.get(id)
        if (!keepDestination && row && source !== undefined) {
          this.active.set(id, { ...row, agent: source })
        }
        this.moving.delete(id)
      }
      this.pump()
    }
  }

  dispose() {
    this.disposed = true
    this.cancelPoll()
    for (const waiter of this.queue.values()) {
      waiter.finish(new PoolClosed())
    }
    this.moving.clear()
    this.active.clear()
  }
}
