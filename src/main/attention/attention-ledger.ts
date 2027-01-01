// The alerts kept back, and the cards that give them to the owner. Each step is one write, and what goes
// out is written off only afterwards: a stop in between finds an alert still waiting or its card still
// without a banner, never neither.
import type SyncDatabase from '../sqlite/sync-database'
import type { AttentionHoldReason } from '../../shared/attention/attention-router'
import type {
  AlertChannel,
  AlertChannels,
  AlertRef,
  AttentionWake,
  HeldAlert,
  WentOut
} from './attention-alert'
import { stillOpen } from './open-questions'

type Row = Record<string, unknown>

/** What was answered meanwhile: alerts that are gone for it, and those that tell of less now. */
export type AnsweredAlerts = { gone: AlertRef[]; fewer: HeldAlert[] }
/** Those on one new card, unless all were answered, and all that was found answered on the way. */
export type GivenOut = AnsweredAlerts & { wake: AttentionWake | null }

export type NewCard = {
  reason: AttentionHoldReason
  /** The owner is looking, so it needs no banner. */
  seen: boolean
  /** The other cards at hand. An alert on any but these is given out anew: that card was made, and the one
   *  who asked for it never heard. */
  beside: readonly number[]
}

/** What waited under an id, or was on this card. */
export type KeptBefore = { alert: HeldAlert; card?: Omit<AttentionWake, 'alerts'> }

const optional = (value: unknown): number | undefined =>
  value === null || value === undefined ? undefined : Number(value)

function heldOf(row: Row): HeldAlert {
  const deadlineAt = optional(row.deadline_at)
  const tellBy = optional(row.tell_by)
  const announcedAt = optional(row.announced_at)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `hold` writes these columns, from a HeldAlert's own fields.
  return {
    id: String(row.id),
    version: Number(row.version),
    category: row.category,
    blocking: row.blocking,
    reason: row.reason,
    to: { desktop: row.desktop === 1, phone: row.phone === 1 },
    title: String(row.title),
    ...(typeof row.detail === 'string' ? { detail: row.detail } : {}),
    target: JSON.parse(String(row.target)),
    heldAt: Number(row.held_at),
    releaseAt: Number(row.release_at),
    ...(deadlineAt === undefined ? {} : { deadlineAt }),
    ...(tellBy === undefined ? {} : { tellBy }),
    ...(announcedAt === undefined ? {} : { announcedAt })
  } as HeldAlert
}

/** Whether an alert that was put away before has still to go out by its own ways: one that waits does, and
 *  one on a card while that card's banner does. */
const stillOwed = (by: AlertChannel): string =>
  `(wake_id IS NULL OR (SELECT wake.${by} FROM attention_wakes AS wake WHERE wake.id = wake_id))`

export class AttentionLedger {
  constructor(
    private readonly db: SyncDatabase,
    private readonly transaction: <T>(write: () => T) => T
  ) {}

  waiting(): HeldAlert[] {
    return this.db
      .prepare('SELECT * FROM attention_holds WHERE wake_id IS NULL ORDER BY held_at, id')
      .all()
      .map(heldOf)
  }

  wakes(): AttentionWake[] {
    return this.db
      .prepare('SELECT * FROM attention_wakes ORDER BY id')
      .all()
      .map((row) => ({
        id: Number(row.id),
        createdAt: Number(row.created_at),
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `giveOut` writes this column, from an AttentionHoldReason.
        reason: row.reason as AttentionHoldReason,
        due: { desktop: row.desktop === 1, phone: row.phone === 1 },
        alerts: this.onCard(Number(row.id))
      }))
  }

  private onCard(wake: number): HeldAlert[] {
    return this.db
      .prepare('SELECT * FROM attention_holds WHERE wake_id = ? ORDER BY held_at, id')
      .all(wake)
      .map(heldOf)
  }

  /** Keeps one back. The same alert again says it anew and waits as long as it now must; when a window
   *  and the phones both tell of it, it waits for both. */
  hold(alert: HeldAlert): void {
    this.transaction(() => {
      this.write(alert)
      // It may have been on an open card, which goes with the last of what it held.
      this.dropEmptyCards()
    })
  }

  private write(alert: HeldAlert): void {
    this.db
      .prepare(
        `INSERT INTO attention_holds (id, version, category, blocking, reason, desktop, phone, title,
           detail, target, held_at, release_at, deadline_at, tell_by, announced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET version = excluded.version, reason = excluded.reason,
           title = excluded.title,
           desktop = MAX(excluded.desktop, desktop AND ${stillOwed('desktop')}),
           phone = MAX(excluded.phone, phone AND ${stillOwed('phone')}),
           detail = excluded.detail, target = excluded.target, release_at = excluded.release_at,
           held_at = CASE WHEN wake_id IS NULL THEN held_at ELSE excluded.held_at END,
           deadline_at = excluded.deadline_at, tell_by = excluded.tell_by,
           announced_at = excluded.announced_at, wake_id = NULL`
      )
      .run(
        alert.id,
        alert.version,
        alert.category,
        alert.blocking,
        alert.reason,
        Number(alert.to.desktop),
        Number(alert.to.phone),
        alert.title,
        alert.detail ?? null,
        JSON.stringify(alert.target),
        alert.heldAt,
        alert.releaseAt,
        alert.deadlineAt ?? null,
        alert.tellBy ?? null,
        alert.announcedAt ?? null
      )
  }

  /** Undoes a write that was given up on, and any before it that were too, whether they were made after all
   *  or not: their alert goes out by these ways instead, which nothing waited for before that. What was there
   *  under its id then is as it `was`. */
  takeBack({ id, version }: AlertRef, gone: AlertChannels, was?: KeptBefore): void {
    this.transaction(() => {
      const { changes } = this.db
        .prepare(
          `UPDATE attention_holds SET desktop = desktop AND NOT ?, phone = phone AND NOT ?
            WHERE id = ? AND version <= ? AND wake_id IS NULL`
        )
        .run(Number(gone.desktop), Number(gone.phone), id, version)
      if (was && Number(changes) > 0) {
        this.putBack(was)
      }
      this.dropWithoutWays({ id, version })
    })
  }

  private putBack({ alert, card }: KeptBefore): void {
    if (!card) {
      // For those ways that are left.
      this.write({ ...alert, to: { desktop: false, phone: false } })
      return
    }
    this.db
      .prepare(
        `INSERT OR IGNORE INTO attention_wakes (id, created_at, reason, desktop, phone)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(card.id, card.createdAt, card.reason, Number(card.due.desktop), Number(card.due.phone))
    this.db.prepare('DELETE FROM attention_holds WHERE id = ?').run(alert.id)
    this.write(alert)
    this.db.prepare('UPDATE attention_holds SET wake_id = ? WHERE id = ?').run(card.id, alert.id)
  }

  /** One that has nowhere left to go out waits no more. */
  private dropWithoutWays({ id, version }: AlertRef): void {
    this.db
      .prepare(
        `DELETE FROM attention_holds
          WHERE id = ? AND version <= ? AND wake_id IS NULL AND desktop = 0 AND phone = 0`
      )
      .run(id, version)
  }

  /** Takes off what was answered, as the item and goal stores know it now. */
  settleAnswered(items: string, now: number): AnsweredAlerts {
    return this.transaction(() => this.dropAnswered(items, now))
  }

  private dropAnswered(items: string, now: number): AnsweredAlerts {
    const alerts = this.db.prepare('SELECT * FROM attention_holds').all().map(heldOf)
    const { gone, fewer } = stillOpen(alerts, { items, goals: this.db, now })
    const update = this.db.prepare(
      'UPDATE attention_holds SET target = ?, deadline_at = ?, tell_by = ? WHERE id = ?'
    )
    for (const { id, target, deadlineAt, tellBy } of fewer) {
      update.run(JSON.stringify(target), deadlineAt ?? null, tellBy ?? null, id)
    }
    this.remove(gone)
    return { gone, fewer }
  }

  /** Puts those still waiting for an answer on one new card. No card when all of them were answered. */
  giveOut(ids: readonly string[], card: NewCard, items: string, now: number): GivenOut {
    return this.transaction(() => {
      const answered = this.dropAnswered(items, now)
      const id = Number(
        this.db
          .prepare('INSERT INTO attention_wakes (created_at, reason) VALUES (?, ?)')
          .run(now, card.reason).lastInsertRowid
      )
      const move = this.db.prepare(
        `UPDATE attention_holds SET wake_id = ? WHERE id = ?
           AND (wake_id IS NULL OR wake_id NOT IN (SELECT value FROM json_each(?)))`
      )
      for (const alert of ids) {
        move.run(id, alert, JSON.stringify(card.beside))
      }
      const alerts = this.onCard(id)
      const due = {
        desktop: !card.seen && alerts.some(({ to }) => to.desktop),
        phone: !card.seen && alerts.some(({ to }) => to.phone)
      }
      this.db
        .prepare('UPDATE attention_wakes SET desktop = ?, phone = ? WHERE id = ?')
        .run(Number(due.desktop), Number(due.phone), id)
      this.dropEmptyCards()
      const wake = { id, createdAt: now, reason: card.reason, due, alerts }
      return { wake: alerts.length > 0 ? wake : null, ...answered }
    })
  }

  /** These went out, each by one way. An alert sent alone waits no more once it has none left. */
  delivered(parts: readonly WentOut[]): void {
    this.transaction(() => {
      for (const part of parts) {
        if ('announcedAt' in part) {
          // Also of one that is on a card.
          this.db
            .prepare(
              `UPDATE attention_holds SET announced_at = COALESCE(announced_at, ?)
                WHERE id = ? AND version <= ?`
            )
            .run(part.announcedAt, part.alert.id, part.alert.version)
        } else if ('wake' in part) {
          this.db.prepare(`UPDATE attention_wakes SET ${part.by} = 0 WHERE id = ?`).run(part.wake)
        } else {
          const { id, version } = part.alert
          this.db
            .prepare(
              `UPDATE attention_holds SET ${part.by} = 0
                WHERE id = ? AND version <= ? AND wake_id IS NULL`
            )
            .run(id, version)
          this.dropWithoutWays(part.alert)
        }
      }
    })
  }

  /** These wait no more: the owner dealt with them somewhere, or they went out after all. A card left
   *  with none is gone, and one that came anew since stays. */
  settle(refs: readonly AlertRef[]): void {
    this.transaction(() => this.remove(refs))
  }

  private remove(refs: readonly AlertRef[]): void {
    const remove = this.db.prepare('DELETE FROM attention_holds WHERE id = ? AND version <= ?')
    refs.forEach(({ id, version }) => remove.run(id, version))
    this.dropEmptyCards()
  }

  private dropEmptyCards(): void {
    this.db.exec(
      `DELETE FROM attention_wakes
        WHERE id NOT IN (SELECT wake_id FROM attention_holds WHERE wake_id IS NOT NULL)`
    )
  }

  /** The owner closed the card; what was on it goes with it. */
  close(wake: number): void {
    this.db.prepare('DELETE FROM attention_wakes WHERE id = ?').run(wake)
  }
}
