// Sends what waited, each by every way out it has still to go. What went one way is written off for that
// way alone; what could not be sent is tried again with the next minute, and only there. A stop before
// it is written off sends it once more, under the same id, rather than never.
import type { OwnerNotice } from '../runtime/push/notifications/owner-notice'
import { noticeOfHeld } from './alert-of'
import {
  ALERT_CHANNELS,
  LONGEST_HOLD_MS,
  nameOf,
  type AlertChannel,
  type AlertOutcome,
  type AlertRef,
  type HeldAlert,
  type WentOut
} from './attention-alert'
import type { AttentionStoreRemote } from './attention-store-ops'
import type { OpenAlerts } from './open-alerts'
import { wakeNotices, withoutPast } from './wake-notice'

export type HeldDeliveryDeps = {
  /** Hands what waited to one way out: a banner here, or the phones, which each show one of these. Says of
   *  each of them when somebody first `took` it, also when another phone did not. */
  send: (
    notices: readonly OwnerNotice[],
    by: AlertChannel,
    took: (notice: OwnerNotice, at: number) => void
  ) => AlertOutcome | Promise<AlertOutcome>
  /** Since when some phone has this, while another is still to have it. */
  pushedSince: (notice: Pick<OwnerNotice, 'tryOf'>) => number | undefined
  now: () => number
}

/** When somebody first took each of these. */
type Took = ReadonlyMap<OwnerNotice, number>

/** What the host does around it. */
type Rounds = {
  /** Runs this after whatever the host is at, with the store it has then. */
  inTurn: (run: (store: AttentionStoreRemote) => Promise<void>) => Promise<void>
  /** Puts one that nothing here can show by itself on a card. */
  toCard: (store: AttentionStoreRemote, alert: HeldAlert) => Promise<void>
}

export class HeldDelivery {
  /** What is on its way, and booked in a turn of the host's once it is known what became of it. */
  private going = new Map<string, Promise<void>>()
  /** What went out and is not written off yet, so no failed write ever sends it twice. */
  private owed: WentOut[] = []

  constructor(
    private readonly deps: HeldDeliveryDeps,
    private readonly open: OpenAlerts,
    private readonly rounds: Rounds
  ) {}

  /** Another profile's store: nothing sent so far is in it. */
  startOver(): void {
    this.going = new Map()
    this.owed = []
  }

  /** Sends one by itself, as it would have gone at first. */
  sendAlone(alert: HeldAlert): void {
    const { id, version } = alert
    for (const by of ALERT_CHANNELS.filter((way) => alert.to[way])) {
      const notice = noticeOfHeld(alert)
      const notices = this.isTooLate(alert) ? [] : [notice]
      this.start(nameOf(alert), by, notices, async (outcome, took, store) => {
        this.hadBy([alert], took.get(notice))
        const waits = this.open.waiting.get(id)
        // Answered on the way, or it came anew and waits again, or its owner had it given out meanwhile.
        if (waits?.version !== version || outcome === 'failed') {
          return
        }
        const left = { ...waits, to: { ...waits.to, [by]: false } }
        this.open.waiting.set(id, left)
        if (outcome === 'sent') {
          this.owed.push({ by, alert: { id, version } })
        }
        if (left.to.desktop || left.to.phone) {
          return
        }
        if (left.announcedAt !== undefined) {
          this.open.waiting.delete(id)
          this.owed.push(...ALERT_CHANNELS.map((way) => ({ by: way, alert: { id, version } })))
        } else {
          await this.rounds.toCard(store, left)
        }
      })
    }
  }

  /** Somebody has these since then, if at all. */
  private hadBy(alerts: readonly HeldAlert[], announcedAt: number | undefined): void {
    if (announcedAt === undefined) {
      return
    }
    for (const { id, version } of alerts) {
      const alert = { id, version }
      this.open.had(alert, announcedAt)
      this.owed.push({ alert, announcedAt })
    }
  }

  /** Whether this one goes on alone, or is given up on, though others like it are put on a card: there, it
   *  would ring once more where it was shown already, or after it ran out. */
  staysAlone(alert: HeldAlert): boolean {
    return this.isUnderWay(alert) || this.isTooLate(alert)
  }

  /** Whether some phone has this one, while another is still to have it. */
  private isUnderWay(alert: HeldAlert): boolean {
    return this.deps.pushedSince(noticeOfHeld(alert)) !== undefined
  }

  /** What one has shown is not sent to another once it ran out, nor after as long as anything waits. */
  private isTooLate({ announcedAt, deadlineAt = Infinity }: HeldAlert): boolean {
    return (
      announcedAt !== undefined &&
      this.deps.now() >= Math.min(deadlineAt, announcedAt + LONGEST_HOLD_MS)
    )
  }

  isSending(alert: AlertRef): boolean {
    return ALERT_CHANNELS.some((by) => this.going.has(`${nameOf(alert)}:${by}`))
  }

  /** The one banner of each card that still has to go out, by each way it has not. What one has shown is
   *  not sent to another once it ran out, nor after as long as anything waits: only what that banner named,
   *  as each way tells of its own. */
  announce(): void {
    for (const wake of this.open.wakes) {
      for (const by of ALERT_CHANNELS.filter((way) => wake.due[way])) {
        const now = this.deps.now()
        const isLast = now - wake.createdAt >= LONGEST_HOLD_MS
        const left = wakeNotices(withoutPast(wake, now), by)
        const notices = left.map(({ notice }) => notice)
        this.start(`wake:${wake.id}`, by, notices, async (outcome, took) => {
          left.forEach(({ notice, told }) => this.hadBy(told, took.get(notice)))
          if (outcome !== 'failed' || isLast) {
            this.open.wentOut(wake.id, by)
            this.owed.push({ by, wake: wake.id })
          }
        })
      }
    }
  }

  /** Ends once nothing is on its way any more. */
  async idle(): Promise<void> {
    while (this.going.size > 0) {
      await Promise.all(this.going.values())
    }
  }

  /** Takes what went out off the disk. Until that is done, a restart sends it again. */
  async writeOff(store: AttentionStoreRemote): Promise<void> {
    if (this.owed.length === 0) {
      return
    }
    try {
      await store.delivered(this.owed)
      this.owed = []
    } catch (error) {
      console.warn('[attention] what went out could not be written off yet', error)
    }
  }

  private start(
    what: string,
    by: AlertChannel,
    notices: readonly OwnerNotice[],
    book: (outcome: AlertOutcome, took: Took, store: AttentionStoreRemote) => Promise<void>
  ): void {
    const { going } = this
    const name = `${what}:${by}`
    if (going.has(name)) {
      return
    }
    const took = new Map<OwnerNotice, number>()
    const sent = this.send(notices, by, took).then((outcome) =>
      this.rounds.inTurn(async (store) => {
        // Not once another profile's alerts are the ones at hand.
        if (this.going === going) {
          await book(outcome, took, store)
          await this.writeOff(store)
        }
      })
    )
    going.set(
      name,
      sent
        .catch((error: unknown) =>
          console.warn('[attention] what went out could not be booked', error)
        )
        .finally(() => going.delete(name))
    )
  }

  private async send(
    notices: readonly OwnerNotice[],
    by: AlertChannel,
    took: Map<OwnerNotice, number>
  ): Promise<AlertOutcome> {
    try {
      return notices.length > 0
        ? await this.deps.send(notices, by, (notice, at) => void took.set(notice, at))
        : 'none'
    } catch (error) {
      console.warn('[attention] an alert that waited could not be sent', error)
      return 'failed'
    }
  }
}
