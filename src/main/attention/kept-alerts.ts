// Puts alerts away on disk. Each gets a greater version than any before it, so what becomes of one write
// never touches a later alert under the same id. A write that fails takes back only what it brought. What
// waited before it waits on, also for the same way out, until the alert that could not be put away got to
// the owner by that way: it may yet reach nobody.
import type { AttentionDecision } from '../../shared/attention/attention-router'
import {
  ALERT_CHANNELS,
  inAny,
  isMeant,
  without,
  type AlertChannels,
  type AlertFate,
  type AlertRef,
  type AttentionAlert,
  type HeldAlert
} from './attention-alert'
import type { KeptBefore } from './attention-ledger'
import type { AttentionState } from './attention-store'
import type { AttentionStoreRemote } from './attention-store-ops'
import type { HeldDeliveryDeps } from './held-delivery'
import { anew, hadSince, reworded, type OpenAlerts } from './open-alerts'

type Keeping = {
  store: Pick<AttentionStoreRemote, 'takeBack' | 'settle' | 'delivered'>
  /** Writes what this gives there, which is asked for right before: never until what is there was added, and
   *  not at all when that can't be read. */
  hold: (alert: () => HeldAlert) => Promise<void>
  /** Whether what is at hand is still what this store has. */
  isCurrent: () => boolean
  kept: () => void
}

/** An alert on its way to the disk. */
type Write = {
  /** By its final version once the store was read. */
  held: HeldAlert
  keeping: Keeping
  /** The ways its sender sends it by, if it can't be put away. */
  own: AlertChannels
  /** Whether the store was asked to write it. */
  begun: boolean
  /** The ways it got to its owner by instead. */
  got: AlertChannels
  /** Since when they have it so, if only on one phone. */
  gotAt?: number
  /** What waited under its id as it came, which `earlier` had still to write if that is known. A store that
   *  is read only later may add to it. */
  before?: HeldAlert
  /** The card one of its id was on when its profile was left. */
  card?: KeptBefore
  earlier?: Write
  /** Whether the disk took it, as far as could be told. */
  safe: Promise<boolean>
  /** What became of a later one, which has all that this one brought. */
  later?: Promise<boolean>
  /** Whether it goes out after all. By then what it did to the disk is undone. */
  fate?: Promise<boolean>
}

const NO_WAY: AlertChannels = { desktop: false, phone: false }

/** Of a write that failed, with those right before it that did too: what waited before the first, and the ways
 *  that nothing under its id waited for then, which go with them. */
async function undone(write: Write): Promise<{ before?: HeldAlert; gone: AlertChannels }> {
  const failed = [write]
  for (let one = write; one.earlier && !(await one.earlier.safe); one = one.earlier) {
    failed.push(one.earlier)
  }
  const before = failed.at(-1)?.before
  const own = inAny(...failed.map((one) => one.own))
  return { before, gone: before ? without(own, before.to) : own }
}

export class KeptAlerts {
  private lastVersion = 0
  /** The last write of each id, while it is on its way. */
  private readonly writing = new Map<string, Write>()
  /** By the alert as its sender has it, who tells once it got somewhere. */
  private readonly writes = new WeakMap<AttentionAlert, Write>()
  /** Those that came while the store was still to be read, in that order; null once it was. */
  private early: Write[] | null = []
  /** How much greater their versions are since then. */
  private raised = 0
  /** What was on its way to each store as its profile was left. */
  private readonly left = new Map<string, Promise<unknown>>()

  constructor(
    private readonly open: OpenAlerts,
    private readonly deps: Pick<HeldDeliveryDeps, 'now' | 'pushedSince'>
  ) {}

  /** Another profile's store is the one at hand from now on, and nothing of this one's says anything of what
   *  is there. Comes before what is open is let go. */
  startOver(path: string): void {
    const writes = [...this.writing.values()]
    for (const write of writes) {
      write.card = this.open.onCard(write.held.id)
    }
    this.left.set(
      path,
      Promise.allSettled([this.left.get(path), ...writes.map(({ fate }) => fate)])
    )
    this.writing.clear()
    this.early = []
    this.raised = 0
  }

  /** Ends once this store has all that was on its way there, or what failed of it is undone. */
  async leftBehind(path: string): Promise<void> {
    await this.left.get(path)
  }

  /** What the disk had at a start, but what waited there and `isOver`, beside what was kept in the
   *  meantime. */
  add(
    { waiting, wakes }: Pick<AttentionState, 'waiting' | 'wakes'>,
    isOver: (alert: HeldAlert) => boolean,
    store: Keeping['store']
  ): void {
    const early = this.early ?? []
    this.early = null
    this.raise(early, [...waiting, ...wakes.flatMap(({ alerts }) => alerts)])
    const later = ({ id }: HeldAlert): Write[] => early.filter(({ held }) => held.id === id)
    const known = (alert: HeldAlert): HeldAlert =>
      hadSince(alert, later(alert).find(({ gotAt }) => gotAt !== undefined)?.gotAt)
    const left = waiting.flatMap((alert) => {
      const to = without(alert.to, inAny(...later(alert).map(({ got }) => got)))
      return !isOver(alert) && (to.desktop || to.phone) ? reworded({ ...known(alert), to }) : []
    })
    early.forEach((write) => this.writeOff(write, store))
    for (const alert of left) {
      // It waited before all that are on their way to the disk under its id, and does again if they fail.
      for (let write = this.writing.get(alert.id); write; write = write.earlier) {
        write.before = write.before ? anew(write.before, alert) : alert
      }
    }
    this.open.add(
      left,
      wakes.map((wake) => ({ ...wake, alerts: wake.alerts.map(known) }))
    )
    // One that is on its way to the disk may yet not get there, and its card has it until it does.
    for (const alert of this.open.waiting.values()) {
      if (!this.writing.has(alert.id)) {
        this.open.takeOffCards(alert)
      }
    }
  }

  /** Whatever came before the store was read came after all that was there, also when the clock was set back
   *  since: its version is the greater one. */
  private raise(early: readonly Write[], there: readonly AlertRef[]): void {
    const last = Math.max(0, ...there.map(({ version }) => version))
    const [first] = early
    this.raised = first ? Math.max(0, last + 1 - first.held.version) : 0
    const raised = (alert: HeldAlert): HeldAlert => ({
      ...alert,
      version: alert.version + this.raised
    })
    for (const write of early) {
      write.held = raised(write.held)
      write.before = write.before && raised(write.before)
    }
    for (const alert of this.open.waiting.values()) {
      this.open.waiting.set(alert.id, raised(alert))
    }
    this.lastVersion = Math.max(this.lastVersion + this.raised, last)
  }

  /** These by the versions they have when that is asked, which may be only once the store was read. */
  named(refs: readonly AlertRef[]): () => AlertRef[] {
    const { raised } = this
    return () => refs.map(({ id, version }) => ({ id, version: version + this.raised - raised }))
  }

  /** What became of the push of one that could not be put away. One phone may have taken it, and another
   *  not. */
  pushed(alert: AttentionAlert, fate: AlertFate): void {
    const since = this.deps.pushedSince(alert)
    if (fate === 'sent' || since !== undefined) {
      this.got(alert, { desktop: false, phone: fate === 'sent' }, since)
    }
  }

  /** This one could not be put away, and got to its owner these ways instead. What waits under its id since
   *  before that goes these ways no more, and by any other only until it runs out. */
  got(alert: AttentionAlert, ways: AlertChannels, since = this.deps.now()): void {
    const write = this.writes.get(alert)
    if (!write) {
      return
    }
    const { held, keeping } = write
    write.got = inAny(write.got, ways)
    write.gotAt ??= held.announcedAt ?? since
    // While the store is still to be read, what waits there is not at hand: `add` sees to that.
    if (keeping.isCurrent() && !this.early) {
      this.open.had(held, write.gotAt)
      const waits = this.open.waiting.get(held.id)
      if (waits && isMeant(waits, held)) {
        this.waitFor(waits, without(waits.to, ways))
      }
    }
    this.writeOff(write, keeping.store)
  }

  private writeOff({ held, got, gotAt }: Write, store: Keeping['store']): void {
    if (gotAt !== undefined) {
      const alert = { id: held.id, version: held.version }
      const parts = ALERT_CHANNELS.filter((by) => got[by]).map((by) => ({ by, alert }))
      store.delivered([{ alert, announcedAt: gotAt }, ...parts]).catch(() => undefined)
    }
  }

  /** What waits under its id is this, for these ways, or nothing when there are none. */
  private waitFor(alert: HeldAlert, to: AlertChannels): void {
    if (to.desktop || to.phone) {
      this.open.waiting.set(alert.id, { ...alert, to })
    } else {
      this.open.waiting.delete(alert.id)
    }
  }

  /** Puts it away. False once it is safe on disk; true when it can't be, and goes out. */
  keep(
    alert: AttentionAlert,
    decision: Extract<AttentionDecision, { hold: true }>,
    keeping: Keeping
  ): Promise<boolean> {
    const { id } = alert
    const { ownerAsked: _, ...rest } = alert
    const before = this.open.waiting.get(id)
    // Greater than any before it, also those of an earlier start.
    this.lastVersion = Math.max(this.lastVersion + 1, this.deps.now())
    const held: HeldAlert = {
      ...rest,
      version: this.lastVersion,
      // A window and the phones may both tell of it, each for its own way out.
      to: before ? inAny(alert.to, before.to) : alert.to,
      reason: decision.reason,
      heldAt: before?.heldAt ?? this.deps.now(),
      releaseAt: decision.until,
      // One phone may have it from before it was put away.
      announcedAt: this.deps.pushedSince(alert)
    }
    this.open.waiting.set(id, held)
    const earlier = this.writing.get(id)
    const write: Write = {
      held,
      keeping,
      begun: false,
      got: NO_WAY,
      own: alert.to,
      before,
      earlier,
      safe: Promise.resolve(false)
    }
    write.safe = this.safely(() =>
      keeping.hold(() => {
        write.begun = true
        return write.held
      })
    )
    this.early?.push(write)
    this.writes.set(alert, write)
    this.writing.set(id, write)
    const fate = this.fateOf(write)
    write.fate = fate
    if (earlier) {
      earlier.later = fate
    }
    void fate.finally(() => this.writing.get(id) === write && this.writing.delete(id))
    return fate
  }

  private async safely(write: () => Promise<void>): Promise<boolean> {
    try {
      await write()
      return true
    } catch (error) {
      console.warn('[attention] an alert could not be put away, so it goes out', error)
      return false
    }
  }

  private async fateOf(write: Write): Promise<boolean> {
    const { store, isCurrent, kept } = write.keeping
    if (await write.safe) {
      if (isCurrent()) {
        this.open.takeOffCards(write.held)
      }
      kept()
      return false
    }
    const { before, gone } = await undone(write)
    if (write.later) {
      return write.later
    }
    const { held } = write
    const waits = this.open.waiting.get(held.id)
    if (isCurrent() && waits?.version !== held.version) {
      // The owner dealt with it meanwhile. It may have been written after all, after the answer was given
      // up on.
      store.settle([held]).catch(() => undefined)
      return false
    }
    if (write.begun) {
      const card = isCurrent() ? this.open.onCard(held.id) : write.card
      const was = card ?? (before && { alert: before })
      store.takeBack({ id: held.id, version: held.version }, gone, was).catch(() => undefined)
    }
    if (waits && isCurrent()) {
      this.waitFor(before ?? waits, without(waits.to, gone))
    }
    return true
  }
}
