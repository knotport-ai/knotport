import { installCodexCatalogRevalidation } from '@/runtime/native-chat/model-catalogs/install-codex-catalog-revalidation'
import {
  agentPickerCatalogJobs,
  agentPickerCatalogNeedsRequeue,
  AgentPickerCatalogRetries,
  initialAgentPickerSupportReads,
  pickAgentPickerAdmittedIndex,
  projectAgentPickerEntries,
  requeueSettledSupportReads,
  updateAgentPickerCatalog,
  type AgentPickerCatalogJob,
  type AgentPickerSupportRead
} from './agent-picker-catalog-jobs'
import {
  evictWarmAgentPickerCatalog,
  evictWarmAgentPickerCatalogJobs,
  isVerifiedCodexPickerCatalog,
  keepVerifiedCodexPickerCatalog,
  seedAgentPickerCatalogJobs,
  warmAgentPickerCatalogScopeFor,
  writeWarmAgentPickerCatalog
} from './agent-picker-warm-catalog-cache'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type {
  AgentPickerAcquisitionObserver as Observer,
  AgentPickerAcquisitionReads as Reads
} from './agent-picker-inventory-source'

type ReadKind = 'catalog' | 'refresh' | 'support'

export class AgentPickerAcquisition {
  readonly observers = new Set<Observer>()
  entries: AgentPickerEntry[]
  settingsPending = false
  private demand?: AbortController
  private outstanding = { catalog: 0, refresh: 0, support: 0 }
  private queued: Record<ReadKind, Set<number>>
  private supports = new Map<number, AgentPickerSupportRead>()
  private jobs: AgentPickerCatalogJob[]
  private defaults: AgentPickerEntry[]
  private stopInvalidation?: () => void
  private stopRevalidation?: () => void
  private physicalCatalogs = 0
  private retries = new AgentPickerCatalogRetries()

  constructor(
    readonly key: string,
    private initial: AgentPickerEntry[],
    private reads: Reads,
    private onIdle: () => void
  ) {
    this.jobs = agentPickerCatalogJobs(initial)
    const seeded = seedAgentPickerCatalogJobs(
      initial,
      this.jobs,
      (entry) => this.scopeFor(entry),
      reads.initialCatalog
    )
    this.entries = seeded.entries
    this.defaults = initial
    this.supports = initialAgentPickerSupportReads(initial)
    this.queued = {
      catalog: seeded.queued,
      refresh: new Set(),
      support: new Set(this.supports.keys())
    }
  }

  private scopeFor(entry: AgentPickerEntry) {
    return warmAgentPickerCatalogScopeFor(this.key, entry, this.reads.cacheScope)
  }

  private admitAll() {
    this.admit('catalog')
    this.admit('refresh')
    this.admit('support')
  }

  observe(observer: Observer) {
    const first = this.observers.size === 0
    this.observers.add(observer)
    if (first) {
      if (this.demand) {
        this.jobs = this.jobs.map((job) => ({ ...job }))
      }
      this.demand = new AbortController()
      this.outstanding = { catalog: 0, refresh: 0, support: this.outstanding.support }
      let context = this.reads.catalogContext?.()
      this.stopInvalidation = this.reads.subscribeInvalidation?.(() => {
        const next = this.reads.catalogContext?.()
        const reset = context !== next || !this.reads.catalogContext
        context = next
        const matches = (view: AgentPickerEntry) =>
          this.reads.refreshOnInvalidation?.(view) !== false
        if (reset) {
          this.outstanding = { catalog: 0, refresh: 0, support: this.outstanding.support }
          evictWarmAgentPickerCatalogJobs(this.jobs, this.entries, (e) => this.scopeFor(e), matches)
        }
        this.requeueCatalogs(matches, false, reset)
        this.publish()
        this.admit('catalog')
      })
      this.requeueCatalogs(agentPickerCatalogNeedsRequeue)
      this.requeueCatalogs(isVerifiedCodexPickerCatalog)
      if (this.jobs.some(({ index }) => this.entries[index].agent === 'codex')) {
        this.stopRevalidation = installCodexCatalogRevalidation(() => {
          this.requeueCatalogs(isVerifiedCodexPickerCatalog)
          this.admit('catalog')
        })
      }
      requeueSettledSupportReads(this.supports, this.queued.support)
      if (!this.settingsPending && this.reads.settings) {
        this.defaults = this.initial
        this.readSettings(this.reads.settings)
      }
      this.entries = this.project()
    }
    observer.publish(this.entries)
    this.admitAll()
    return () => {
      this.observers.delete(observer)
      if (!this.observers.size) {
        this.demand?.abort()
        this.retries.cancel()
        this.stopRevalidation?.()
        this.stopInvalidation?.()
        this.stopInvalidation = undefined
        this.queued.refresh.clear()
        this.jobs.forEach((job, index) => {
          if (this.entries[job.index].catalogRead !== 'settled') {
            this.queued.catalog.add(index)
          }
        })
      }
      this.retire()
    }
  }

  private publish() {
    for (const observer of this.observers) {
      observer.publish(this.entries)
    }
  }

  private project(reopen = false) {
    const defaults =
      reopen && this.reads.settings && !this.settingsPending ? this.initial : this.defaults
    return projectAgentPickerEntries(defaults, this.entries, this.supports, reopen)
  }

  /** Reads an agent's models again while the picker stays open, as reopening it would; with
   *  `relist`, the host lists them again first. */
  retry(agent: string, relist = false) {
    if (!this.observers.size) {
      return
    }
    evictWarmAgentPickerCatalogJobs(
      this.jobs,
      this.entries,
      (entry) => this.scopeFor(entry),
      (view) => view.agent === agent && view.agent !== 'codex'
    )
    this.requeueCatalogs((view) => view.agent === agent, relist)
    this.publish()
    this.admit('catalog')
  }

  prioritize() {
    if (this.observers.size) {
      this.admitAll()
    }
  }

  /** With `relist`, a read already running may answer from before the Refresh: it no longer counts. */
  private requeueCatalogs(
    matches: (view: AgentPickerEntry) => boolean,
    relist = false,
    reset = false
  ) {
    for (const [index, job] of this.jobs.entries()) {
      const view = this.entries[job.index]
      if ((reset || relist || view.catalogRead !== 'pending') && matches(view)) {
        this.jobs[index] = relist ? { ...job, relist } : reset ? { ...job } : job
        this.queued.refresh.delete(index)
        this.queued.catalog.add(index)
        this.entries = updateAgentPickerCatalog(this.entries, job, {
          ...(reset ? { catalog: { origin: 'unknown' } } : {}),
          catalogRead: 'pending'
        })
      }
    }
  }

  currentEntries() {
    // Pending sibling I/O owns its request, never renewed authority for completed defaults.
    return this.observers.size ? this.entries : this.project(true)
  }

  private readSettings(read: NonNullable<Reads['settings']>) {
    this.settingsPending = true
    void read()
      .catch(() => undefined)
      .then((entries) => {
        if (entries) {
          this.defaults = entries
        }
        this.settingsPending = false
        this.entries = this.project()
        this.publish()
        this.retire()
      })
  }

  private async readCatalog(entry: AgentPickerEntry, index: number, wait: boolean) {
    const job = this.jobs[index]
    const signal = this.demand!.signal
    // A Refresh waits for the listing it starts, or the answer is the catalog from before it.
    const catalog = await this.reads.catalog(entry, wait || !!job.relist, signal, job.relist)
    if (job !== this.jobs[index] || (signal.aborted && this.observers.size > 0) || !catalog) {
      return
    }
    delete job.relist
    // An open picker waits on a running listing, and again when a wait used its whole budget.
    const refresh =
      !signal.aborted &&
      !catalog.completionWaitEnded &&
      this.observers.size > 0 &&
      (catalog.waitExpired === true || catalog.listingInProgress === true)
    const previous = this.entries[job.index]
    const hold = keepVerifiedCodexPickerCatalog(previous, catalog)
    if (refresh) {
      this.queued.refresh.add(index)
    } else if (catalog.unavailable) {
      evictWarmAgentPickerCatalog(this.scopeFor(entry))
    } else if (!hold && !catalog.completionWaitEnded) {
      writeWarmAgentPickerCatalog(this.scopeFor(entry), catalog)
    }
    this.entries = updateAgentPickerCatalog(this.entries, job, {
      catalog: hold ? previous.catalog : catalog,
      catalogRead: refresh ? 'pending' : catalog.completionWaitEnded ? 'failed' : 'settled'
    })
  }

  private admit(kind: ReadKind) {
    while (this.observers.size && this.queued[kind].size) {
      const index = pickAgentPickerAdmittedIndex(
        [...this.queued[kind]],
        [...this.observers].map((o) => o.selected()),
        this.entries,
        this.jobs,
        kind === 'support',
        this.outstanding[kind]
      )
      if (index === undefined) {
        break
      }
      this.queued[kind].delete(index)
      const outstanding = this.outstanding
      outstanding[kind]++
      const entry = this.entries[kind !== 'support' ? this.jobs[index].index : index]
      if (kind === 'support') {
        this.supports.set(index, { state: 'pending' })
      } else {
        this.physicalCatalogs++
      }
      const job = this.jobs[index]
      const signal = this.demand!.signal
      const read =
        kind !== 'support'
          ? this.readCatalog(entry, index, kind === 'refresh').catch((error: unknown) => {
              if (job === this.jobs[index] && !signal.aborted) {
                const retry = () => {
                  if (job === this.jobs[index] && !signal.aborted && this.observers.size) {
                    this.queued.catalog.add(index)
                    this.admit('catalog')
                  }
                }
                this.entries = updateAgentPickerCatalog(this.entries, job, {
                  catalogRead: this.retries.failed(error, job, this.observers.size > 0, retry)
                })
              }
            })
          : this.reads
              .support(entry)
              .catch(() => undefined)
              .then((value) => {
                this.supports.set(index, { state: 'settled', value })
                this.entries = this.project()
              })
      void read
        .catch(() => undefined)
        .then(() => {
          if (kind === 'support') {
            this.outstanding.support--
          } else {
            outstanding[kind]--
            this.physicalCatalogs--
          }
          this.publish()
          this.admit(kind)
          if (kind !== 'support') {
            this.admit(kind === 'catalog' ? 'refresh' : 'catalog')
          }
          this.retire()
        })
    }
  }

  private retire() {
    const idle = !this.observers.size && !this.settingsPending && !this.physicalCatalogs
    if (idle && !this.outstanding.support) {
      this.onIdle()
    }
  }

  diagnostics() {
    return {
      observers: this.observers.size,
      settings: Number(this.settingsPending),
      ...this.outstanding
    }
  }
}
