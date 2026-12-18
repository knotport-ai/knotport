import type { AdmissionCard } from '../admission-cards'
import type { ScanStatus, ScheduleScan } from '../../../../../shared/orchestration/scheduler'
import type { HarnessProfile } from '../../../../../shared/harness/harness-profile'
import type { OrchestrationDb } from '../../db/orchestration-db'
import { orchestrationReader } from '../../db/reader-worker/orchestration-reader-client'
import { readPlacement, saveScan } from '../../db/schedule-scans'
import { ScanRetries } from './retries'
import {
  batchSize,
  parseScans,
  peerLimit,
  scanPeer,
  scanPrompt,
  scanSetFingerprint,
  type ScanInput,
  type ScanPeer
} from './contract'

/** `prompt` is the guided text. `promptFor` rebuilds it for the profile the chosen model resolves to. */
type Generate = (
  prompt: string,
  signal: AbortSignal,
  promptFor?: (profile: HarnessProfile) => string
) => Promise<{ model: string; raw: string } | null>

// Successful scans by request fingerprint. A batch identical to one already answered reuses the
// answer instead of launching another quadrant-scan session.
const resultCacheLimit = 32

const scanners = new WeakMap<OrchestrationDb, ScheduleScanner>()
export function scannerFor(db: OrchestrationDb) {
  return scanners.get(db)
}

export class ScheduleScanner {
  status?: ScanStatus
  private readonly controller = new AbortController()
  private readonly cards = new Map<string, ScanInput>()
  private readonly newest = new Map<string, { revision: number; fingerprint: string }>()
  private readonly retries = new ScanRetries()
  private readonly results = new Map<string, { model: string; scans: Map<string, ScheduleScan> }>()
  private itemLinks: AdmissionCard[] = []
  admissionItems() {
    return this.itemLinks
  }
  private items = new Map<string, string>()
  // Every open task a view or the item store showed, newest last, for relating a batch to the rest.
  private readonly peers = new Map<string, ScanPeer>()
  private readonly changed = new Set<string>()
  private readonly detach: () => void
  private timer?: ReturnType<typeof setTimeout>
  private running = false
  private cursor: number | null = 0
  private refresh = false

  constructor(
    private db: OrchestrationDb,
    private generate: Generate,
    private delay = 3500
  ) {
    if (scanners.has(db)) {
      throw new Error('A schedule scanner already owns this database')
    }
    // A rolled-back write can wake a read, but cannot supply a task to the prompt.
    db.db.function('schedule_changed', (key: unknown) => {
      if (this.controller.signal.aborted) {
        return null
      }
      this.revisitTask(String(key))
      return null
    })
    db.db.exec(`
      CREATE TEMP TRIGGER IF NOT EXISTS schedule_added AFTER INSERT ON main.tasks
        BEGIN SELECT schedule_changed(NEW.id); END;
      CREATE TEMP TRIGGER IF NOT EXISTS schedule_edited AFTER UPDATE ON main.tasks
        WHEN OLD.spec IS NOT NEW.spec OR OLD.status IS NOT NEW.status OR OLD.deps IS NOT NEW.deps
          OR OLD.task_title IS NOT NEW.task_title OR OLD.display_name IS NOT NEW.display_name
          OR OLD.run_id IS NOT NEW.run_id OR OLD.parent_id IS NOT NEW.parent_id
        BEGIN SELECT schedule_changed(NEW.id); END;
      CREATE TEMP TRIGGER IF NOT EXISTS schedule_removed AFTER DELETE ON main.tasks
        BEGIN SELECT schedule_changed(OLD.id);
        DELETE FROM schedule_scans WHERE task_key='task:' || OLD.id; END;
      CREATE TEMP TRIGGER IF NOT EXISTS schedule_objective AFTER UPDATE ON main.runs
        WHEN OLD.objective IS NOT NEW.objective OR OLD.legacy IS NOT NEW.legacy
        BEGIN SELECT schedule_changed(id) FROM tasks WHERE run_id=NEW.id; END;
      CREATE TEMP TRIGGER IF NOT EXISTS schedule_linked AFTER INSERT ON main.dispatch_contexts
        WHEN NEW.origin_ref IS NOT NULL BEGIN SELECT schedule_changed(NEW.task_id); END;
      CREATE TEMP TRIGGER IF NOT EXISTS schedule_link_changed AFTER UPDATE ON main.dispatch_contexts
        WHEN OLD.origin_ref IS NOT NEW.origin_ref OR (NEW.origin_ref IS NOT NULL AND NEW.status IS NOT OLD.status)
        BEGIN SELECT schedule_changed(NEW.task_id); END;
      CREATE TEMP TRIGGER IF NOT EXISTS schedule_unlinked AFTER DELETE ON main.dispatch_contexts
        WHEN OLD.origin_ref IS NOT NULL BEGIN SELECT schedule_changed(OLD.task_id); END;
    `)
    this.detach = db.onClose(() => this.dispose())
    scanners.set(db, this)
    this.schedule()
  }

  private revisitTask(id: string) {
    if (this.running) {
      this.changed.add(id)
    }
    this.cursor = 0
    this.schedule()
  }

  itemFingerprint(key: string) {
    return this.items.get(key)
  }

  // Observe cache hits as well as misses. A slower view cannot undo a newer observation
  // after its queued input has been consumed. Hash order breaks equal timestamp ties.
  observe(input: ScanInput) {
    const { key, sourceRevision: revision, fingerprint } = input
    if (revision === undefined) {
      return fingerprint
    }
    const current = this.newest.get(key)
    if (
      current &&
      (revision < current.revision ||
        (revision === current.revision && fingerprint <= current.fingerprint))
    ) {
      return current.fingerprint
    }
    this.newest.set(key, { revision, fingerprint })
    if (current?.fingerprint !== fingerprint) {
      this.cards.delete(key)
      this.retries.forget(key)
    }
    return fingerprint
  }

  /** Open tasks a view shows. They give later batches context without being scanned again. */
  rememberPeers(inputs: Iterable<ScanInput>) {
    for (const input of inputs) {
      this.peers.delete(input.key)
      this.peers.set(input.key, scanPeer(input))
    }
    for (const key of this.peers.keys()) {
      if (this.peers.size <= 4 * peerLimit) {
        break
      }
      this.peers.delete(key)
    }
  }

  private peerList() {
    return [...this.peers.values()].slice(-peerLimit)
  }

  replaceItems(inputs: ScanInput[]) {
    const latest = new Map(inputs.map((input) => [input.key, input.fingerprint]))
    for (const key of this.items.keys()) {
      if (!latest.has(key)) {
        this.cards.delete(key)
        this.retries.forget(key)
        this.peers.delete(key)
      }
    }
    this.rememberPeers(inputs)
    for (const input of inputs) {
      if (this.items.get(input.key) !== input.fingerprint) {
        this.offer(input)
      }
    }
    this.items = latest
    this.itemLinks = inputs.flatMap(({ linkedItem, key, fingerprint }) =>
      linkedItem ? [{ ...linkedItem, key, fingerprint, updatedAt: 0 }] : []
    )
    this.db.workerAdmissionChanged?.()
  }

  offer(input: ScanInput) {
    if (
      input.key.startsWith('task:') ||
      this.observe(input) !== input.fingerprint ||
      this.retries.blocked(input) ||
      this.cards.get(input.key)?.fingerprint === input.fingerprint
    ) {
      return
    }
    this.cards.set(input.key, input)
    this.schedule()
  }

  /** Forget every cached answer, so the next batch launches a fresh scan even when nothing changed. */
  forceRescan() {
    this.results.clear()
    this.cursor = 0
    this.schedule()
  }

  quotaChanged = () => {
    if (this.running) {
      this.refresh = true
    }
    if (this.status !== 'deferred' && this.status !== 'paused') {
      return
    }
    this.status = undefined
    this.schedule()
  }

  private schedule() {
    if (this.controller.signal.aborted || this.running || this.timer || this.status) {
      return
    }
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.run()
    }, this.delay)
    this.timer.unref()
  }

  private current(input: ScanInput) {
    return input.key.startsWith('task:')
      ? !this.changed.has(input.key.slice(5))
      : this.cards.get(input.key)?.fingerprint === input.fingerprint
  }

  private remember(fingerprint: string, model: string, scans: Map<string, ScheduleScan>) {
    this.results.delete(fingerprint)
    this.results.set(fingerprint, { model, scans })
    for (const key of this.results.keys()) {
      if (this.results.size <= resultCacheLimit) {
        break
      }
      this.results.delete(key)
    }
  }

  private applyReply(
    batch: ScanInput[],
    peers: ScanPeer[],
    reply: { model: string; raw: string },
    fingerprint: string
  ) {
    let results: ReturnType<typeof parseScans>
    try {
      results = parseScans(reply.raw, batch, peers)
    } catch {
      for (const input of batch) {
        if (!this.current(input)) {
          continue
        }
        this.cards.delete(input.key)
        this.retries.failed(input, () => {
          if (input.key.startsWith('task:')) {
            this.revisitTask(input.key.slice(5))
          } else {
            this.offer(input)
          }
        })
      }
      return
    }
    // Cached before the currency check: a task that changed and changed back rescans for free.
    this.remember(fingerprint, reply.model, results)
    this.saveResults(batch, reply.model, results)
  }

  private saveResults(batch: ScanInput[], model: string, results: Map<string, ScheduleScan>) {
    for (const input of batch) {
      if (!this.current(input)) {
        continue
      }
      saveScan(this.db, input, model, results.get(input.key)!)
      this.db.workerAdmissionChanged?.()
      this.retries.forget(input.key)
      this.cards.delete(input.key)
    }
  }

  private async run() {
    this.running = true
    this.changed.clear()
    this.refresh = false
    const { signal } = this.controller
    try {
      const page =
        this.cursor === null
          ? { batch: [], next: null }
          : await orchestrationReader().read(this.db, 'scanBatch', this.cursor, signal)
      signal.throwIfAborted()
      const batch: ScanInput[] = page.batch.filter(
        (task) => !this.changed.has(task.key.slice(5)) && !this.retries.blocked(task)
      )
      // Cards can arrive from overlapping views. Check the durable record again before launch.
      let checked = 0
      for (const [key, input] of this.cards) {
        if (batch.length === batchSize || ++checked > 64) {
          break
        }
        const row = this.db.db
          .prepare('SELECT fingerprint,version,placement FROM schedule_scans WHERE task_key=?')
          .get(key)
        if (row?.fingerprint === input.fingerprint && readPlacement(row)) {
          this.cards.delete(key)
        } else {
          batch.push(input)
        }
      }
      const peers = batch.length ? this.peerList() : []
      const fingerprint = batch.length ? scanSetFingerprint(batch, peers) : ''
      const cached = this.results.get(fingerprint)
      if (cached) {
        this.saveResults(batch, cached.model, cached.scans)
      } else if (batch.length) {
        this.status = 'scanning'
        const reply = await this.generate(scanPrompt(batch, peers), signal, (profile) =>
          scanPrompt(batch, peers, profile)
        )
        signal.throwIfAborted()
        if (!reply) {
          this.status = 'deferred'
          return
        }
        this.applyReply(batch, peers, reply, fingerprint)
      }
      this.status = undefined
      if (!this.changed.size) {
        this.cursor = page.next
      }
    } catch {
      if (!signal.aborted) {
        this.status = 'paused'
      }
    } finally {
      this.running = false
      if (this.refresh && this.status === 'deferred') {
        this.status = undefined
      }
      if (this.cursor !== null || this.cards.size) {
        this.schedule()
      }
    }
  }

  dispose() {
    if (this.controller.signal.aborted) {
      return
    }
    clearTimeout(this.timer)
    this.controller.abort()
    this.detach()
    this.retries.dispose()
    this.newest.clear()
    this.results.clear()
    this.cards.clear()
    this.peers.clear()
    scanners.delete(this.db)
  }
}
