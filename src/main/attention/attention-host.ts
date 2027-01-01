// The one place every alert of this computer passes before it goes out. It decides from memory alone,
// so an alert that goes out is never late for it: the profile, what waits and the owner's choices are
// all at hand. One that waits is on disk before its sender is told so, and leaves the disk only once it
// went out. Holding is off until the owner turns it on; until then each decision is only counted.
import {
  attentionApplies,
  type AttentionDecision,
  type AttentionHoldReason
} from '../../shared/attention/attention-router'
import type { GoalHours } from '../../shared/attention/quiet-hours'
import {
  ATTENTION_PREVIEW_DAYS,
  type AttentionCardView,
  type AttentionView
} from '../../shared/attention/attention-view'
import { viewOfHeld } from './alert-of'
import {
  nameOf,
  type AlertFate,
  type AlertRef,
  type AttentionAlert,
  type AttentionGate,
  type HeldAlert
} from './attention-alert'
import { AttentionLearning, type AttentionLearningDeps } from './attention-learning'
import { AttentionRules } from './attention-rules'
import type { AttentionStoreRemote } from './attention-store-ops'
import { BotQuietHours } from './bot-quiet-hours'
import { HeldDelivery, type HeldDeliveryDeps } from './held-delivery'
import { KeptAlerts } from './kept-alerts'
import { OpenAlerts } from './open-alerts'
import { StoreAtHand, type ActiveStore } from './store-at-hand'

const EARLY_LIMIT = 500

export type AttentionHostDeps = AttentionLearningDeps &
  HeldDeliveryDeps & {
    /** The active profile's store, and the file that names it. */
    store: () => ActiveStore
    /** Those of these alerts, asked outside the bots' own stores, that were answered or taken back, as
     *  far as this computer knows at this moment. */
    answered: (alerts: readonly HeldAlert[]) => readonly AlertRef[]
    /** Finds out anew what that goes by, for these, which are about to be told. */
    refresh: (alerts: readonly HeldAlert[]) => Promise<void>
    /** What waits or was learned changed; windows read it again. */
    changed: () => void
  }

export class AttentionHost implements AttentionGate {
  private readonly learning: AttentionLearning
  private readonly open = new OpenAlerts()
  private readonly kept: KeptAlerts
  private readonly delivery: HeldDelivery
  private readonly rules: AttentionRules
  private readonly stores: StoreAtHand
  private learnedSince: number | null = null
  /** What the owner dealt with before the store was read. */
  private early: ((alert: Pick<HeldAlert, 'id' | 'target'>) => boolean)[] = []
  private turn: Promise<unknown> = Promise.resolve()

  /** When goals keep quiet, with the learned night once holding is on. */
  readonly goalHours: GoalHours

  constructor(private readonly deps: AttentionHostDeps) {
    this.learning = new AttentionLearning(deps)
    this.rules = new AttentionRules(deps)
    this.goalHours = this.rules.goalHours
    this.kept = new KeptAlerts(this.open, deps)
    this.delivery = new HeldDelivery(deps, this.open, {
      inTurn: (run) => this.inTurn(run),
      toCard: (store, alert) => this.giveOut(store, [alert], false)
    })
    this.stores = new StoreAtHand({
      active: () => deps.store(),
      read: (store) => this.read(store),
      leave: (store) => this.leave(store)
    })
  }

  admits(alert: AttentionAlert): true | Promise<boolean> {
    try {
      const decision = this.rules.decide(alert)
      return !attentionApplies(decision, this.deps.settings()) || this.keep(alert, decision)
    } catch (error) {
      // A fault in here is no reason to keep an alert from its owner.
      console.warn('[attention] an alert went out without asking the rules', error)
      return true
    }
  }

  went(alert: AttentionAlert, by: 'banner' | 'phone', pushed?: Promise<AlertFate>): void {
    if (by === 'banner') {
      this.kept.got(alert, { desktop: true, phone: false })
    }
    pushed?.then((fate) => this.kept.pushed(alert, fate)).catch(() => undefined)
    // A phone keeps still while its owner is at the computer, so that is no interruption.
    if (by === 'banner' || this.deps.desktopAway() !== false) {
      this.learning.count(alert.id, this.rules.eventOf(alert), false)
    }
  }

  settle(dealtWith: (alert: Pick<HeldAlert, 'id' | 'target'>) => boolean): void {
    if (!this.stores.atHand?.isRead && this.early.length < EARLY_LIMIT) {
      this.early.push(dealtWith)
    }
    this.settleRefs(this.open.all().filter(dealtWith))
  }

  /** Everything due this minute, one round at a time. Ends once what it sent went out or could not. */
  async tick(): Promise<void> {
    await this.round()
    await this.delivery.idle()
  }

  private round(): Promise<void> {
    return this.inTurn(async (store) => {
      try {
        await this.learn(store)
      } catch (error) {
        // What waits is still given out: a rhythm that can't be read must keep nothing back.
        console.warn('[attention] the rhythm could not be brought up to date', error)
      }
      await this.release(store)
    })
  }

  private async learn(store: AttentionStoreRemote): Promise<void> {
    const profile = await this.learning.tick(store)
    if (profile) {
      this.rules.profile = profile
      this.deps.changed()
    }
    const { holding, learning } = this.deps.settings()
    if (holding || learning) {
      this.rules.botQuiet = new BotQuietHours(await store.quietHours())
    }
  }

  /** Gives the owner all that waits now, without another banner: they are looking at it. */
  deliverNow(): Promise<void> {
    return this.inTurn(async (store) => {
      const waiting = [...this.open.waiting.values()]
      await this.deps.refresh(waiting)
      await this.settleAnswered(store)
      await this.giveOut(store, waiting, true)
    })
  }

  close(wakes: readonly number[]): Promise<void> {
    return this.inTurn(async (store) => {
      this.open.close(wakes)
      for (const id of wakes) {
        await store.close(id)
      }
      this.deps.changed()
    })
  }

  /** Deletes all that was learned. What waits for the owner still reaches them. */
  forget(): Promise<void> {
    return this.inTurn(async (store) => {
      await this.learning.forget(store)
      this.rules.profile = null
      this.learnedSince = this.deps.now()
      this.deps.changed()
    })
  }

  /** What waits or is on the card under this id. */
  find(id: string): HeldAlert | undefined {
    return this.open.all().find((alert) => alert.id === id)
  }

  card(): Promise<AttentionCardView | null> {
    return this.inTurn(async (store) => {
      await this.settleAnswered(store)
      return this.open.card()
    })
  }

  async view(): Promise<AttentionView> {
    await this.round()
    return this.inTurn(async (store) => {
      return {
        profile: this.rules.profile,
        learnedSince: this.learnedSince,
        preview: await store.preview(
          this.deps.settings(),
          this.deps.timeZone(),
          ATTENTION_PREVIEW_DAYS,
          this.deps.now()
        ),
        waiting: [...this.open.waiting.values()].map(viewOfHeld)
      }
    })
  }

  /** Runs this after whatever the host is at, with the store it has then. It ends early once another profile
   *  is the active one. */
  private inTurn<T>(run: (store: AttentionStoreRemote) => Promise<T>): Promise<T> {
    const turn = this.turn.then(async () => run(await this.stores.load()))
    this.turn = turn.catch(() => undefined)
    return turn
  }

  /** Takes in what this store has, beside what came in the meantime. Nothing goes out of it before what was
   *  answered is settled. */
  private async read(store: ActiveStore): Promise<void> {
    await this.kept.leftBehind(store.path)
    const { profile, learnFrom, waiting, wakes } = await store.calls.state()
    if (this.stores.atHand !== store) {
      return
    }
    this.rules.profile = profile
    this.learnedSince = learnFrom > 0 ? learnFrom : null
    const early = this.early.splice(0)
    const isOver = (alert: HeldAlert): boolean => early.some((dealtWith) => dealtWith(alert))
    const over = [...waiting, ...wakes.flatMap(({ alerts }) => alerts)].filter(isOver)
    this.kept.add({ waiting, wakes }, isOver, store.calls)
    // Only what was there then: one of these may have come anew since, and is still on its way to the disk.
    this.letGo(over, (refs) => store.calls.settle(refs))
    if (waiting.length + wakes.length > 0) {
      this.deps.changed()
    }
  }

  private leave({ path }: ActiveStore): void {
    this.early = []
    this.kept.startOver(path)
    this.open.clear()
    this.learning.startOver()
    this.delivery.startOver()
    this.rules.profile = null
  }

  /** Puts it away. False once it is safe on disk; true when it can't be. */
  private keep(
    alert: AttentionAlert,
    decision: Extract<AttentionDecision, { hold: true }>
  ): Promise<boolean> {
    const store = this.stores.current()
    const event = this.rules.eventOf(alert)
    return this.kept.keep(alert, decision, {
      store: store.calls,
      hold: (held) => this.stores.onceRead(store, () => store.calls.hold(held())),
      isCurrent: () => this.stores.atHand === store,
      kept: () => {
        this.learning.count(alert.id, event, true)
        this.deps.changed()
      }
    })
  }

  private settleRefs(refs: readonly AlertRef[]): void {
    const store = this.stores.atHand
    if (store) {
      const named = this.kept.named(refs)
      this.letGo(refs, () => this.stores.onceRead(store, () => store.calls.settle(named())))
    }
  }

  private letGo(
    alerts: readonly AlertRef[],
    settle: (gone: readonly AlertRef[]) => Promise<void>
  ): void {
    if (alerts.length === 0) {
      return
    }
    const gone = alerts.map(({ id, version }) => ({ id, version }))
    this.open.letGo(gone)
    settle(gone)
      .then(() => this.deps.changed())
      .catch(() => console.warn('[attention] a settled alert could not be taken off the list'))
  }

  /** Lets go of what was answered meanwhile, here or on another device. */
  private async settleAnswered(store: AttentionStoreRemote): Promise<void> {
    if (this.open.all().length === 0) {
      return
    }
    const { gone, fewer } = await store.settleAnswered(this.deps.files().items, this.deps.now())
    this.settled(gone, fewer)
    // Last, with nothing awaited after it: what goes out next is still unanswered.
    this.settleNow()
  }

  /** The approvals among them, whose answers are at hand. */
  private settleNow(): void {
    this.settleRefs(this.deps.answered(this.open.all()))
  }

  private settled(gone: readonly AlertRef[], fewer: readonly HeldAlert[]): void {
    this.open.letGo(gone)
    this.open.update(fewer)
    if (gone.length + fewer.length > 0) {
      this.deps.changed()
    }
  }

  /** Tells only what it asked about right before. One that comes due or anew while that takes its time has
   *  its turn with the next round, which asks about it first. */
  private async release(store: AttentionStoreRemote): Promise<void> {
    const telling = this.open.toTell((alert) => this.rules.waitsUntil(alert).until === null)
    if (telling.length > 0) {
      await this.deps.refresh(telling)
    }
    await this.delivery.writeOff(store)
    await this.settleAnswered(store)
    this.delivery.announce()
    const askedAbout = new Set(telling.map(nameOf))
    const due: HeldAlert[] = []
    for (const alert of this.open.waiting.values()) {
      const waits = this.rules.waitsUntil(alert)
      if (waits.until === null) {
        if (!askedAbout.has(nameOf(alert))) {
          continue
        }
        if (waits.alone || this.delivery.staysAlone(alert)) {
          this.delivery.sendAlone(alert)
        } else if (!this.delivery.isSending(alert)) {
          due.push(alert)
        }
      } else if (waits.until !== alert.releaseAt) {
        this.open.waiting.set(alert.id, { ...alert, releaseAt: waits.until })
      }
    }
    await this.giveOut(store, due, false)
  }

  /** Puts those of these that still wait on one card. `seen`: its owner is looking, so it needs no
   *  banner. */
  private async giveOut(
    store: AttentionStoreRemote,
    ready: readonly HeldAlert[],
    seen: boolean
  ): Promise<void> {
    const due = ready.filter((alert) => this.open.waits(alert))
    if (due.length === 0) {
      return
    }
    const reason: AttentionHoldReason =
      due.find((alert) => alert.reason !== 'do_not_disturb')?.reason ?? 'do_not_disturb'
    const { wake, gone, fewer } = await store.giveOut(
      due.map(({ id }) => id),
      { reason, seen, beside: this.open.wakes.map(({ id }) => id) },
      this.deps.files().items,
      this.deps.now()
    )
    this.settled(gone, fewer)
    if (this.open.moveToCard(due, wake)) {
      this.settleNow()
      this.delivery.announce()
    }
    this.deps.changed()
  }
}
