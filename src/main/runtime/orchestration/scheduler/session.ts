import { scannerFor } from './scan/scanner'
import { boardInput } from './scan/contract'
import { randomUUID } from 'node:crypto'
import type {
  BoardSeed,
  Frame,
  Pool,
  ProposalResult,
  Propose,
  ScheduleEvent,
  ScheduleTask
} from '../../../../shared/orchestration/scheduler'
import type { OrchestrationDb } from '../db/orchestration-db'
import { orchestrationReader } from '../db/reader-worker/orchestration-reader-client'
import { saveProposal } from '../db/schedule-source'
import { SchedulerClient } from './client'
import { projectTasks } from './projection'
import type { Answer } from './protocol'

type Resources = Pick<Frame, 'slots' | 'quotas'> & Omit<Pool, 'revision'>
export function diff(previous: Frame | undefined, next: Frame): ScheduleEvent {
  if (!previous) {
    return { ...next, type: 'snapshot' }
  }
  const old = new Map(previous.rows.map((r) => [r.key, r]))
  const rows = next.rows.filter((r) => {
    const before = old.get(r.key)
    old.delete(r.key)
    return JSON.stringify(before) !== JSON.stringify(r)
  })
  return { ...next, type: 'delta', base: previous.seq, rows, removed: [...old.keys()] }
}

/** One serialized view per subscription. The DB fence arbitrates between views and restarts. */
export class ScheduleSession {
  readonly stream = randomUUID()
  private frame?: Frame
  private tasks: ScheduleTask[] = []
  private readonly inputs = new Map<string, NonNullable<ReturnType<typeof boardInput>>>()
  private closed = false
  private busy = Promise.resolve()
  private pending = new Map<string, Propose>()
  constructor(
    readonly db: OrchestrationDb,
    private cards: BoardSeed[],
    private seq: number,
    private resources: (agents: string[]) => Promise<Resources>,
    private emit: (event: ScheduleEvent) => void,
    private worker = new SchedulerClient()
  ) {
    for (const card of cards) {
      if (card.botUid || card.key.startsWith('knotport:item:')) {
        continue
      }
      const input = boardInput(card)
      if (input) {
        this.inputs.set(card.key, input)
      }
    }
  }

  private enqueue<T>(fn: () => Promise<T>) {
    const result = this.busy.then(() => {
      if (this.closed) {
        throw new Error('Schedule closed')
      }
      return fn()
    })
    this.busy = result.then(
      () => {},
      () => {}
    )
    return result
  }
  refresh() {
    return this.enqueue(() => this.load())
  }
  private async load() {
    const source = await orchestrationReader().read(
      this.db,
      'schedule',
      this.cards.map((card) => card.key)
    )
    const agents = new Set<string>()
    for (const row of source.rows) {
      if (row.agent) {
        agents.add(row.agent)
      }
    }
    const { slots, quotas, ...info } = await this.resources([...agents])
    if (this.closed) {
      return
    }
    const pool = { ...info, revision: source.revision }
    const scanner = scannerFor(this.db)
    for (const { key, botUid } of this.cards) {
      const input = this.inputs.get(key)
      const stored = source.scans.get(key)
      // Only the host reads complete bot items. Suppress an old placement even before
      // the first host snapshot, when the board has only an item summary.
      const hostFingerprint = scanner?.itemFingerprint(key)
      if (scanner && (hostFingerprint || botUid || key.startsWith('knotport:item:'))) {
        if (stored?.fingerprint !== hostFingerprint) {
          source.scans.delete(key)
        }
      } else if (input) {
        const latest = scanner?.observe(input) ?? input.fingerprint
        if (stored?.fingerprint !== latest) {
          source.scans.delete(key)
        }
      }
    }
    const tasks = projectTasks(source, this.cards)
    for (const task of tasks) {
      const input = this.inputs.get(task.key)
      if (
        input &&
        !source.scans.has(task.key) &&
        !(task.work && task.key.startsWith('knotport:worker:'))
      ) {
        scanner?.offer(input)
      }
    }
    const plan = await this.worker.send({ verb: 'load', tasks, pool, history: source.durations })
    if (!plan.ok) {
      throw new Error(plan.error)
    }
    this.tasks = tasks
    this.publish(plan, { pool, slots, quotas, active: source.rows.filter((r) => r.running).length })
  }
  private publish(
    plan: Extract<Answer, { ok: true }>,
    meta: Pick<Frame, 'pool' | 'slots' | 'quotas' | 'active'>
  ) {
    if (this.closed) {
      return
    }
    const frame: Frame = {
      stream: this.stream,
      seq: ++this.seq,
      revision: plan.revision,
      pool: { ...meta.pool, revision: plan.revision },
      active: meta.active,
      scanStatus: scannerFor(this.db)?.status,
      slots: meta.slots,
      quotas: meta.quotas,
      rows: plan.rows.map((row, i) => {
        const { status, work, after, priority, preference, scan } = this.tasks[i]
        return { ...row, status, work, after, priority, preference, scan }
      })
    }
    const event = diff(this.frame, frame)
    this.frame = frame
    this.emit(event)
  }
  propose(change: Propose): Promise<ProposalResult> {
    const queued = this.pending.get(change.key)
    if (!queued || queued.revision <= change.revision) {
      this.pending.set(change.key, change)
    }
    return this.enqueue(async () => {
      const frame = this.frame
      if (!frame) {
        throw new Error('Schedule not ready')
      }
      if (this.pending.get(change.key) !== change) {
        return { revision: frame.revision, rejected: 'superseded' }
      }
      this.pending.delete(change.key)
      const plan = await this.worker.send(change)
      if (!plan.ok || this.closed) {
        throw new Error('Schedule unavailable')
      }
      if (plan.rejected) {
        return { revision: plan.revision, rejected: plan.rejected }
      }
      let result: ProposalResult
      try {
        result = saveProposal(this.db, change)
      } catch (error) {
        await this.load()
        throw error
      }
      if (result.rejected) {
        await this.load()
        return result
      }
      const task = this.tasks.find((t) => t.key === change.key)!
      task.preference = change.preference ?? undefined
      this.publish(plan, frame)
      return result
    })
  }
  close() {
    this.closed = true
    this.worker.dispose()
  }
}
