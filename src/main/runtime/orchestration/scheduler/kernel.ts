import type {
  Mutation,
  Placement,
  Pool,
  ScheduleTask
} from '../../../../shared/orchestration/scheduler'
import { compile } from './graph'

export function agedPriority(priority: number, waitMs: number) {
  return Math.min(100, priority + Math.floor(Math.max(0, waitMs) / 60000))
}

export function ewma(previous: number, sample: number) {
  return Math.round(0.75 * previous + 0.25 * sample)
}

export class Kernel {
  private graph: ReturnType<typeof compile>
  constructor(
    private tasks: ScheduleTask[],
    private pool: Pool
  ) {
    this.graph = compile(tasks)
  }

  get revision() {
    return this.pool.revision
  }

  apply(change: Mutation, now: number) {
    const i = this.graph.ids.get(change.key)
    if (change.verb === 'propose' && change.revision !== this.pool.revision) {
      return 'stale'
    }
    if (i === undefined) {
      return 'unknown'
    }
    const task = this.tasks[i]
    switch (change.verb) {
      case 'propose':
        task.preference = change.preference ?? undefined
        this.pool.revision++
        break
      case 'heartbeat':
        task.status = 'running'
        task.startedAt ??= now
        task.estimateMs = ewma(task.estimateMs, now - task.startedAt + change.remainingMs)
        break
      case 'settle':
        if (change.outcome === 'yield' && !task.checkpointable) {
          throw new Error('Task cannot yield')
        }
        task.status = change.outcome === 'yield' ? 'queued' : change.outcome
        task.startedAt = undefined
        task.queuedAt = now
    }
    return undefined
  }

  plan(now: number) {
    const {
      tasks,
      pool,
      graph: { deps, conflicts, next, peers }
    } = this
    const n = tasks.length
    const accounts = new Map<string, number>()
    const pending = new Int32Array(n)
    const locks = new Int32Array(n)
    const rows: Placement[] = []
    const active = new Set<number>()
    let heavy = 0
    const queued: number[] = []
    const rank = new Float64Array(n)
    const accountOf = (i: number) => tasks[i].account ?? 'default'
    function occupy(i: number, start: number, finish: number) {
      const row = rows[i]
      row.startMs = start
      row.finishMs = finish
      active.add(i)
      if (tasks[i].scan?.tier === 'L3') {
        heavy++
      }
      const account = accountOf(i)
      accounts.set(account, (accounts.get(account) ?? 0) + 1)
      for (const peer of conflicts[i]) {
        locks[peer]++
      }
    }
    for (let i = 0; i < n; i++) {
      const t = tasks[i],
        pref = t.preference ?? t.scan?.preference
      const effectivePriority = agedPriority(
        pref?.priority ?? t.priority,
        t.status === 'queued' ? now - t.queuedAt : 0
      )
      const running = t.status === 'running'
      rank[i] = running
        ? 1000
        : effectivePriority * 2 +
          (pref?.pin?.x ?? (pref?.preferredLane === 1 || pref?.preferredLane === 3 ? 1 : 0))
      for (const d of deps[i]) {
        if (tasks[d].status !== 'succeeded') {
          pending[i]++
        }
      }
      rows.push({
        key: t.key,
        ready: false,
        startMs: null,
        finishMs: null,
        effectivePriority,
        conflicts: peers[i]
      })
      if (running) {
        occupy(i, now, Math.max(now + 1000, (t.startedAt ?? now) + t.estimateMs))
      } else if (t.status === 'queued') {
        queued.push(i)
      }
    }
    // Only take a slot at the simulated start time. A dependency or an account waiting for
    // capacity must leave this instant free for independent work on the same host.
    queued.sort((a, b) => rank[b] - rank[a] || a - b)
    let clock = now
    let first = 0
    while (true) {
      // A large backlog can take hundreds of slots. Never revisit a fully scheduled prefix.
      while (first < queued.length && rows[queued[first]].startMs !== null) {
        first++
      }
      for (let j = first; j < queued.length; j++) {
        const i = queued[j]
        if (active.size >= pool.capacity) {
          break
        }
        if (rows[i].startMs !== null || pending[i] || locks[i]) {
          continue
        }
        if (heavy && tasks[i].scan?.tier === 'L3') {
          continue
        }
        if ((accounts.get(accountOf(i)) ?? 0) >= pool.accountCap) {
          continue
        }
        rows[i].ready = clock === now
        occupy(i, clock, clock + tasks[i].estimateMs)
      }
      if (!active.size) {
        break
      }
      clock = Infinity
      for (const i of active) {
        clock = Math.min(clock, rows[i].finishMs!)
      }
      for (const i of active) {
        if (rows[i].finishMs !== clock) {
          continue
        }
        active.delete(i)
        if (tasks[i].scan?.tier === 'L3') {
          heavy--
        }
        const account = accountOf(i)
        accounts.set(account, accounts.get(account)! - 1)
        for (const peer of conflicts[i]) {
          locks[peer]--
        }
        for (const child of next[i]) {
          pending[child]--
        }
      }
    }
    return { revision: pool.revision, rows }
  }
}
