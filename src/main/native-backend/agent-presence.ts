import {
  unavailablePresence,
  type PresenceFrame,
  type PresenceFull
} from '../../shared/agent-presence'
import { requestRustDaemon } from './rust-daemon-client'
import { subscribeRustDaemon } from './rust-daemon-framing'
import {
  PresenceRoster,
  PRESENCE_RPC_OPTIONS as RPC_OPTIONS,
  parsePresenceUpdate,
  validPresenceSubjects
} from './agent-presence-roster'

const SUBSCRIPTION_LIMIT = 32
const BATCH_DELAY_MS = 25
const RETRY_DELAY_MS = 1000

type View = {
  subjects: readonly string[]
  remote?: { id: number; epoch: string; revision: number }
  unavailable?: true
  deliver: (frame: PresenceFrame) => void
}
type SnapshotRequest = { subjects: readonly string[]; finish: (frame: PresenceFull) => void }
class AgentPresence {
  private readonly views = new Set<View>()
  private readonly remoteViews = new Map<number, View>()
  private snapshots: SnapshotRequest[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private flushing = false
  private connected = false
  private unsupported = false
  private processGeneration = 0

  readonly roster = new PresenceRoster(
    (subject) => this.isWatched(subject),
    (subject) => {
      if (this.isWatched(subject)) {
        this.schedule(BATCH_DELAY_MS)
      }
    }
  )

  private isWatched(subject: string): boolean {
    for (const view of this.views) {
      if (view.subjects.includes(subject)) {
        return true
      }
    }
    return false
  }

  constructor() {
    subscribeRustDaemon(
      (event) => this.receive(event),
      () => this.disconnect()
    )
  }

  snapshot(subjects: readonly string[]): Promise<PresenceFull> {
    if (!validPresenceSubjects(subjects) || this.snapshots.length === SUBSCRIPTION_LIMIT) {
      return Promise.resolve(unavailablePresence([]))
    }
    return new Promise((finish) => {
      this.snapshots.push({ subjects, finish })
      this.schedule(0)
    })
  }

  subscribe(subjects: readonly string[], onFrame: View['deliver']): () => void {
    if (!validPresenceSubjects(subjects) || this.views.size === SUBSCRIPTION_LIMIT) {
      onFrame(unavailablePresence([]))
      return () => {}
    }
    const view: View = {
      subjects,
      deliver: (frame) => {
        if (this.views.has(view)) {
          onFrame(frame)
        }
      }
    }
    this.views.add(view)
    this.schedule(0)
    return () => {
      this.views.delete(view)
      this.closeRemote(view)
    }
  }

  private closeRemote(view: View): void {
    if (!view.remote) {
      return
    }
    this.remoteViews.delete(view.remote.id)
    void requestRustDaemon(
      { op: 'presence-unsubscribe', subscriptionId: view.remote.id },
      RPC_OPTIONS
    )
    delete view.remote
  }

  private schedule(delay: number): void {
    if (this.flushing || this.timer) {
      return
    }
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.flush()
    }, delay)
    this.timer.unref()
  }

  private async flush(): Promise<void> {
    if (this.views.size === 0 && this.snapshots.length === 0) {
      return
    }
    this.flushing = true
    const generation = this.processGeneration
    const snapshotRequests = this.snapshots
    this.snapshots = []
    const views = [...this.views]
    const subjects = new Set(views.flatMap((view) => [...view.subjects]))
    for (const request of snapshotRequests) {
      for (const subject of request.subjects) {
        subjects.add(subject)
      }
    }
    let retry = false
    try {
      if (!this.connected) {
        if (this.unsupported) {
          return
        }
        const health = await requestRustDaemon<{
          presence?: { version: number; observe: boolean }
        }>({ op: 'health' }, RPC_OPTIONS)
        if (generation !== this.processGeneration) {
          return
        }
        if (health?.presence?.version !== 1 || !health.presence.observe) {
          this.unsupported = health !== null
          return
        }
        this.connected = true
      }
      for (const subject of subjects) {
        if (!(await this.roster.synchronize(subject)) || generation !== this.processGeneration) {
          if (generation === this.processGeneration) {
            this.resync()
          }
          return
        }
      }
      for (const view of views) {
        if (view.remote || !this.views.has(view)) {
          continue
        }
        if (!(await this.openRemote(view, generation))) {
          if (generation === this.processGeneration) {
            this.resync()
          }
          return
        }
      }
      while (snapshotRequests.length > 0) {
        const request = snapshotRequests[0]
        const frame = await requestRustDaemon<PresenceFull>(
          { op: 'presence-snapshot', subjects: request.subjects },
          RPC_OPTIONS
        )
        request.finish(frame ?? unavailablePresence(request.subjects))
        snapshotRequests.shift()
      }
    } finally {
      this.flushing = false
      for (const request of snapshotRequests) {
        request.finish(unavailablePresence(request.subjects))
      }
      for (const view of this.views) {
        if (!view.remote) {
          this.markUnavailable(view)
          retry = true
        }
      }
      if (this.snapshots.length > 0) {
        this.schedule(0)
      } else if (retry) {
        if (!this.unsupported) {
          this.schedule(RETRY_DELAY_MS)
        }
      } else if (
        [...this.views].some((view) => view.subjects.some((id) => this.roster.needsSync(id)))
      ) {
        this.schedule(BATCH_DELAY_MS)
      }
    }
  }

  private async openRemote(view: View, generation: number): Promise<boolean> {
    const result = await requestRustDaemon<{ subscriptionId: number; frame: PresenceFull }>(
      {
        op: 'presence-subscribe',
        subjects: view.subjects
      },
      RPC_OPTIONS
    )
    if (!result || generation !== this.processGeneration) {
      return false
    }
    view.remote = {
      id: result.subscriptionId,
      epoch: result.frame.epoch,
      revision: result.frame.revision
    }
    if (!this.views.has(view)) {
      this.closeRemote(view)
      return true
    }
    this.remoteViews.set(result.subscriptionId, view)
    delete view.unavailable
    view.deliver(result.frame)
    return this.ack(view)
  }

  private async ack(view: View): Promise<boolean> {
    if (!view.remote) {
      return true
    }
    const { id, epoch, revision } = view.remote
    return (
      (await requestRustDaemon(
        { op: 'presence-ack', subscriptionId: id, epoch, revision },
        RPC_OPTIONS
      )) !== null
    )
  }

  private receive(event: unknown): void {
    const update = parsePresenceUpdate(event)
    if (!update) {
      return
    }
    const view = this.remoteViews.get(update.subscriptionId)
    if (!view?.remote) {
      return
    }
    if (
      view.remote.epoch !== update.frame.epoch ||
      view.remote.revision !== update.frame.baseRevision
    ) {
      this.closeRemote(view)
      this.schedule(0)
      return
    }
    view.remote.revision = update.frame.revision
    view.deliver(update.frame)
    void this.ack(view).then((ok) => {
      if (!ok && view.remote?.id === update.subscriptionId) {
        this.closeRemote(view)
        this.schedule(0)
      }
    })
  }

  private markUnavailable(view: View): void {
    if (view.unavailable) {
      return
    }
    view.unavailable = true
    view.deliver(unavailablePresence(view.subjects))
  }

  private disconnect(): void {
    this.connected = false
    this.unsupported = false
    this.processGeneration++
    this.remoteViews.clear()
    this.roster.reset()
    for (const view of this.views) {
      delete view.remote
      this.markUnavailable(view)
    }
    if (this.views.size > 0) {
      this.schedule(RETRY_DELAY_MS)
    }
  }

  private resync(): void {
    for (const view of this.views) {
      this.closeRemote(view)
    }
    this.disconnect()
  }
}

export const agentPresence = new AgentPresence()
