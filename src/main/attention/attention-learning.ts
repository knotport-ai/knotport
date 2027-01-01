// Keeps the owner's rhythm up to date behind their back: a page at a time in the bots DB worker, never
// while an alert waits for an answer. Alerts read only the last profile it worked out.
import type { PastAlert } from '../../shared/attention/attention-replay'
import type { AttentionEvent } from '../../shared/attention/attention-router'
import type { AttentionSettings } from '../../shared/attention/attention-settings'
import type { RhythmProfile } from '../../shared/attention/rhythm-profile'
import type { AttentionStoreRemote } from './attention-store-ops'
import type { RhythmSourceFiles } from './rhythm-sources'

const EVERY_MS = 30 * 60_000
/** One catch-up reads at most this many pages; the rest waits for the next. */
const MOST_PAGES = 400
/** The host and a window tell of one turn within moments of each other. */
const SAME_ALERT_MS = 60_000
const PRESENCE_SLOT_MS = 15 * 60_000

export type AttentionLearningDeps = {
  files: () => RhythmSourceFiles
  settings: () => AttentionSettings
  desktopAway: () => boolean | undefined
  timeZone: () => string
  now: () => number
}

export class AttentionLearning {
  private learnedAt = Number.NEGATIVE_INFINITY
  private zoneLearnedIn: string | null = null
  private presenceSlot: number | null = null
  private presenceForgotten = false
  private readonly counted = new Map<string, number>()
  private uncounted: PastAlert[] = []

  constructor(private readonly deps: AttentionLearningDeps) {}

  /** Another profile's store: nothing read so far is about it. */
  startOver(): void {
    this.learnedAt = Number.NEGATIVE_INFINITY
    this.presenceSlot = null
    this.presenceForgotten = false
    this.uncounted = []
  }

  /** One alert went out or waits. Written down with the next tick, never while it is on its way. */
  count(id: string, event: AttentionEvent, held: boolean): void {
    const now = this.deps.now()
    const { learning, presenceHistory } = this.deps.settings()
    if (!learning || now - (this.counted.get(id) ?? 0) < SAME_ALERT_MS) {
      return
    }
    for (const [known, at] of this.counted) {
      if (now - at >= SAME_ALERT_MS) {
        this.counted.delete(known)
      }
    }
    this.counted.set(id, now)
    const { category, blocking, deadlineAt, tellBy, ownerAsked, quietUntil } = event
    this.uncounted.push({
      at: now,
      category,
      blocking,
      deadlineAt,
      tellBy,
      ownerAsked,
      quietUntil,
      // Where the owner was is theirs to have written down.
      ...(presenceHistory ? { away: this.deps.desktopAway() } : {}),
      held
    })
  }

  /** What is due now. The new profile, when one was worked out; also while nothing is learned any more, once
   *  what presence had taught is taken out of the last one. */
  async tick(store: AttentionStoreRemote): Promise<RhythmProfile | null> {
    const { learning, presenceHistory } = this.deps.settings()
    const now = this.deps.now()
    let without: RhythmProfile | null = null
    if (!presenceHistory) {
      this.uncounted = this.uncounted.map((alert) => {
        const { away: _, ...rest } = alert
        return rest
      })
      without = await this.forgetPresence(store, now)
    }
    if (!learning) {
      this.uncounted = []
      return without
    }
    if (presenceHistory) {
      await this.notePresence(store, now)
    }
    // Before today's own are written: past ones are counted only into an empty list.
    const timeZone = this.deps.timeZone()
    const due = now - this.learnedAt >= EVERY_MS || this.zoneLearnedIn !== timeZone
    const files = due ? this.deps.files() : null
    if (files) {
      // Set first: one that fails waits for the next half hour, too.
      this.learnedAt = now
      this.zoneLearnedIn = timeZone
      await store.recordPastAlerts(files, timeZone, now)
    }
    if (this.uncounted.length > 0) {
      await store.recordAlerts(this.uncounted.splice(0))
    }
    return files ? this.learn(store, files, timeZone, now) : without
  }

  private async learn(
    store: AttentionStoreRemote,
    files: RhythmSourceFiles,
    timeZone: string,
    now: number
  ): Promise<RhythmProfile> {
    for (let page = 0; page < MOST_PAGES; page++) {
      if (!(await store.learn(files, timeZone, now))) {
        break
      }
    }
    return store.reckon(timeZone, now)
  }

  async forget(store: AttentionStoreRemote): Promise<void> {
    this.uncounted = []
    this.presenceSlot = null
    await store.forgetLearned(this.deps.now())
  }

  /** Not wanted, whatever of it was kept before goes too, and the rhythm is worked out without it. */
  private async forgetPresence(
    store: AttentionStoreRemote,
    now: number
  ): Promise<RhythmProfile | null> {
    if (this.presenceForgotten) {
      return null
    }
    this.presenceSlot = null
    const profile = await store.forgetPresence(this.deps.timeZone(), now)
    this.presenceForgotten = true
    return profile
  }

  private async notePresence(store: AttentionStoreRemote, now: number): Promise<void> {
    this.presenceForgotten = false
    const slot = Math.floor(now / PRESENCE_SLOT_MS)
    if (this.deps.desktopAway() === false && slot !== this.presenceSlot) {
      this.presenceSlot = slot
      await store.notePresence(this.deps.timeZone(), now)
    }
  }
}
