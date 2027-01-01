// What waits for the owner and what is on their card, as this process knows it.
import type { AttentionCardView } from '../../shared/attention/attention-view'
import { briefingWords } from '../bots/goals/goal-briefing-words'
import { viewOfHeld } from './alert-of'
import {
  inAny,
  inBoth,
  isMeant,
  type AlertChannel,
  type AlertRef,
  type AttentionWake,
  type HeldAlert
} from './attention-alert'
import type { KeptBefore } from './attention-ledger'

export class OpenAlerts {
  readonly waiting = new Map<string, HeldAlert>()
  private cards: AttentionWake[] = []

  get wakes(): readonly AttentionWake[] {
    return this.cards
  }

  clear(): void {
    this.waiting.clear()
    this.cards = []
  }

  /** Adds what the store had, beside what came while that was read. */
  add(waiting: readonly HeldAlert[], wakes: readonly AttentionWake[]): void {
    for (const alert of waiting) {
      const newer = this.waiting.get(alert.id)
      this.waiting.set(alert.id, newer ? anew(newer, alert) : alert)
    }
    wakes.forEach((wake) => this.addCard(wake))
  }

  addCard(wake: AttentionWake): void {
    this.cards.push({ ...wake, alerts: wake.alerts.map(reworded) })
  }

  all(): HeldAlert[] {
    return [...this.waiting.values(), ...this.onCards()]
  }

  /** One card for the owner, however often they were away since they last closed one. */
  card(): AttentionCardView | null {
    const alerts = this.onCards()
    const last = this.cards.at(-1)
    return last && alerts.length > 0
      ? {
          wakes: this.cards.map(({ id }) => id),
          reason: last.reason,
          alerts: alerts.map(viewOfHeld)
        }
      : null
  }

  /** What is about to go out: those that are due, and what is on a card whose banner still has to. */
  toTell(isDue: (alert: HeldAlert) => boolean): HeldAlert[] {
    return [
      ...[...this.waiting.values()].filter(isDue),
      ...this.cards.flatMap(({ due, alerts }) => (due.desktop || due.phone ? alerts : []))
    ]
  }

  /** The card one of this id is on, and what it says there. */
  onCard(id: string): KeptBefore | undefined {
    for (const { alerts, ...card } of this.cards) {
      const alert = alerts.find((one) => one.id === id)
      if (alert) {
        return { alert, card }
      }
    }
    return undefined
  }

  /** Whether this very alert still waits. */
  waits({ id, version }: AlertRef): boolean {
    return this.waiting.get(id)?.version === version
  }

  letGo(refs: readonly AlertRef[]): void {
    this.waitNoMore(refs)
    this.takeOff((alert) => refs.some((ref) => isMeant(alert, ref)))
  }

  /** Answers with those that did until now. One that came anew since waits on. */
  waitNoMore(refs: readonly AlertRef[]): HeldAlert[] {
    return refs.flatMap((ref) => {
      const alert = this.waiting.get(ref.id)
      return alert && isMeant(alert, ref) && this.waiting.delete(ref.id) ? alert : []
    })
  }

  /** Whatever of these waits no more is on this new card, as the disk has it, for those ways it has not
   *  gone out by yet, and with what is known of who has it. Its owner may have dealt with one while the card
   *  was made, or it came anew and waits again. False when that leaves none. */
  moveToCard(refs: readonly AlertRef[], card: AttentionWake | null): boolean {
    const left = new Map(this.waitNoMore(refs).map((alert) => [alert.id, alert]))
    const alerts = (card?.alerts ?? []).flatMap((alert) => {
      const waited = left.get(alert.id)
      return waited
        ? { ...alert, to: inBoth(alert.to, waited.to), announcedAt: waited.announcedAt }
        : []
    })
    if (card && alerts.length > 0) {
      this.addCard({ ...card, alerts })
    }
    return alerts.length > 0
  }

  private takeOff(isGone: (alert: AlertRef) => boolean): void {
    this.cards = this.cards
      .map((wake) => ({ ...wake, alerts: wake.alerts.filter((alert) => !isGone(alert)) }))
      .filter(({ alerts }) => alerts.length > 0)
  }

  /** News of one on a card takes it off there, as it waits again: also for the ways that card has still to
   *  go out by. */
  takeOffCards({ id, version }: AlertRef): void {
    const isEarlier = (alert: AlertRef): boolean => alert.id === id && alert.version !== version
    for (const { due, alerts } of this.cards) {
      const waits = this.waiting.get(id)
      const earlier = alerts.find(isEarlier)
      if (waits && earlier) {
        const owed = {
          desktop: due.desktop && earlier.to.desktop,
          phone: due.phone && earlier.to.phone
        }
        this.waiting.set(id, { ...waits, to: inAny(waits.to, owed) })
      }
    }
    this.takeOff(isEarlier)
  }

  close(wakes: readonly number[]): void {
    this.cards = this.cards.filter(({ id }) => !wakes.includes(id))
  }

  /** This card's banner needs to go out that way no more. */
  wentOut(wake: number, by: AlertChannel): void {
    this.cards = this.cards.map((card) =>
      card.id === wake ? { ...card, due: { ...card.due, [by]: false } } : card
    )
  }

  /** Somebody has this since then, and with it what waits or is on a card under its id from before. */
  had(ref: AlertRef, at: number): void {
    const known = (alert: HeldAlert): HeldAlert =>
      isMeant(alert, ref) ? hadSince(alert, at) : alert
    const waits = this.waiting.get(ref.id)
    if (waits) {
      this.waiting.set(ref.id, known(waits))
    }
    this.cards = this.cards.map((card) => ({ ...card, alerts: card.alerts.map(known) }))
  }

  /** These still wait or are on a card, with less to tell than before. */
  update(alerts: readonly HeldAlert[]): void {
    for (const less of alerts) {
      const told = (alert: HeldAlert): HeldAlert =>
        alert.id === less.id && alert.version === less.version
          ? reworded({
              ...alert,
              target: less.target,
              deadlineAt: less.deadlineAt,
              tellBy: less.tellBy
            })
          : alert
      const waits = this.waiting.get(less.id)
      if (waits) {
        this.waiting.set(less.id, told(waits))
      }
      this.cards = this.cards.map((wake) => ({ ...wake, alerts: wake.alerts.map(told) }))
    }
  }

  private onCards(): HeldAlert[] {
    return this.cards.flatMap(({ alerts }) => alerts)
  }
}

/** One that came anew waits as it is now, for every way out either of them has and since the first came. */
export const anew = (alert: HeldAlert, earlier: HeldAlert): HeldAlert => ({
  ...alert,
  to: inAny(alert.to, earlier.to),
  heldAt: earlier.heldAt
})

/** Somebody has this one since then, or since longer ago. */
export const hadSince = (alert: HeldAlert, at: number | undefined): HeldAlert => ({
  ...alert,
  announcedAt: alert.announcedAt ?? at
})

/** A briefing names the proposals it still has. */
export function reworded(alert: HeldAlert): HeldAlert {
  const { briefing } = alert.target
  if (!briefing) {
    return alert
  }
  const { title, body } = briefingWords(briefing)
  return { ...alert, title, detail: body }
}
