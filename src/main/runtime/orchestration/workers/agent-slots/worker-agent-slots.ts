// At most N workers run on one agent's account at a time; later starts wait in order for a slot, so a
// burst of starts (or a coordinator's retries) cannot spend the quota or trip the rate limit at once.

/** An open worker Dispatch on an agent; `starting` until its start settled (brief handed over). */
export type OpenAgentWorker = { id: string; starting: boolean }

export type WorkerAgentSlotDeps = {
  openWorkers: (agent: string) => OpenAgentWorker[]
  /** The cap, read on every check so a changed setting applies to the next free slot. */
  cap: () => number
  setTimer: (run: () => void, delayMs: number) => { cancel: () => void }
}

type Waiter = { dispatchId: string; admit: () => void }

/** How often waiting starts check for a slot; a worker ending frees one within this. */
export const WORKER_AGENT_SLOT_POLL_MS = 5_000

export class WorkerAgentSlots {
  private readonly queues = new Map<string, Waiter[]>()
  /** Starts this runtime let through that may still read as starting. */
  private readonly admitted = new Map<string, Set<string>>()
  private poll: { cancel: () => void } | undefined

  constructor(private readonly deps: WorkerAgentSlotDeps) {}

  /** Workers holding a slot: past their start, or let through here. A start still being placed
   *  (another one racing this check) holds none until it passes the gate. */
  running(agent: string): number {
    const admitted = this.admitted.get(agent)
    const open = this.deps.openWorkers(agent)
    if (admitted) {
      const live = new Set(open.map((worker) => worker.id))
      for (const id of admitted) {
        if (!live.has(id)) {
          admitted.delete(id)
        }
      }
    }
    return open.filter((worker) => !worker.starting || admitted?.has(worker.id) === true).length
  }

  /** True, and the slot taken, when `dispatchId` may start now: room, and nobody waiting ahead. */
  tryAdmit(agent: string, dispatchId: string): boolean {
    if ((this.queues.get(agent)?.length ?? 0) > 0 || this.running(agent) >= this.deps.cap()) {
      return false
    }
    this.admit(agent, dispatchId)
    return true
  }

  /** 1-based place in line, or 0 when not waiting. */
  position(agent: string, dispatchId: string): number {
    return (this.queues.get(agent)?.findIndex((w) => w.dispatchId === dispatchId) ?? -1) + 1
  }

  /** Resolves once a slot is free and every earlier start took one; rejects when `signal` aborts. */
  wait(agent: string, dispatchId: string, signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const queue = this.queues.get(agent) ?? []
      this.queues.set(agent, queue)
      const leave = () => {
        const index = queue.findIndex((w) => w.dispatchId === dispatchId)
        if (index !== -1) {
          queue.splice(index, 1)
        }
        if (queue.length === 0) {
          this.queues.delete(agent)
        }
      }
      const onAbort = () => {
        leave()
        reject(signal.reason ?? new Error('aborted'))
        // Leaving can let the next start in.
        this.pump()
      }
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
      queue.push({
        dispatchId,
        admit: () => {
          signal.removeEventListener('abort', onAbort)
          leave()
          this.admit(agent, dispatchId)
          resolve()
        }
      })
      this.pump()
    })
  }

  /** Lets in every start a free slot allows, in order; polls while anyone still waits. */
  pump(): void {
    const cap = this.deps.cap()
    for (const [agent, queue] of this.queues) {
      while (queue.length > 0 && this.running(agent) < cap) {
        queue[0]!.admit()
      }
    }
    if (this.queues.size === 0) {
      this.poll?.cancel()
      this.poll = undefined
    } else {
      this.poll ??= this.deps.setTimer(() => {
        this.poll = undefined
        this.pump()
      }, WORKER_AGENT_SLOT_POLL_MS)
    }
  }

  private admit(agent: string, dispatchId: string): void {
    const admitted = this.admitted.get(agent) ?? new Set<string>()
    admitted.add(dispatchId)
    this.admitted.set(agent, admitted)
  }
}
