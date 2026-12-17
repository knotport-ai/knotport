import type { OpenAgentWorker } from './worker-agent-slots'

type Dependency = { helper: OpenAgentWorker; ancestors: OpenAgentWorker[] }

/** Resolve waits oldest first. An active worker can drain independently unless its
 * completion depends on a pending helper. Removing a satisfiable wait can release
 * multiple ancestors, including holders of different kinds of capacity. */
export class WorkerCapacityDependencies {
  private readonly waiting: Dependency[] = []
  private readonly active: Map<string, OpenAgentWorker>
  private readonly open: Map<string, OpenAgentWorker>
  private readonly host: number
  private readonly account: number

  constructor(
    active: Map<string, OpenAgentWorker>,
    open: Map<string, OpenAgentWorker>,
    host: number,
    account: number
  ) {
    this.active = active
    this.open = open
    this.host = host
    this.account = account
  }

  wouldDeadlock(helper: OpenAgentWorker) {
    const ancestors: OpenAgentWorker[] = []
    const seen = new Set<string>()
    let id = helper.parent
    while (id && !seen.has(id)) {
      seen.add(id)
      const holder = this.active.get(id)
      if (holder) {
        ancestors.push(holder)
      }
      id = this.open.get(id)?.parent
    }
    if (!ancestors.length) {
      return false
    }
    this.waiting.push({ helper, ancestors })
    const pending = new Set(this.waiting)
    while (pending.size) {
      const pinned = new Map<string, OpenAgentWorker>()
      for (const wait of pending) {
        for (const holder of wait.ancestors) {
          pinned.set(holder.id, holder)
        }
      }
      const counts = new Map<string, number>()
      let heavy = false
      for (const holder of pinned.values()) {
        counts.set(holder.agent, (counts.get(holder.agent) ?? 0) + 1)
        heavy ||= !!holder.heavy
      }
      const before = pending.size
      if (pinned.size < this.host) {
        for (const wait of pending) {
          if (
            (counts.get(wait.helper.agent) ?? 0) < this.account &&
            !(heavy && wait.helper.heavy)
          ) {
            pending.delete(wait)
          }
        }
      }
      if (before === pending.size) {
        // Every earlier prefix could drain. Only reject the edge that closed the cycle.
        this.waiting.pop()
        return true
      }
    }
    return false
  }
}
