// The owner's rhythm and the alerts kept back for them (tables of bot-goals.sqlite). Runs only in the
// bots DB worker; the main side reaches it through attention-store-ops.ts. Everything learned can be
// deleted at any time; what waits for the owner is never deleted with it.
import type SyncDatabase from '../sqlite/sync-database'
import { openGoalsDatabase } from '../bots/goals/goal-database'
import {
  replayAttention,
  type AttentionReplay,
  type PastAlert
} from '../../shared/attention/attention-replay'
import type { AttentionSettings } from '../../shared/attention/attention-settings'
import { computeRhythmProfile } from '../../shared/attention/rhythm-model'
import {
  RHYTHM_LIMITS,
  type RhythmMoment,
  type RhythmProfile
} from '../../shared/attention/rhythm-profile'
import { zoneOffsetMinutes } from '../../shared/attention/zoned-clock'
import { readAlertHistory } from './alert-history'
import type { AlertChannels, AlertRef, AttentionWake, HeldAlert, WentOut } from './attention-alert'
import {
  AttentionLedger,
  type AnsweredAlerts,
  type GivenOut,
  type KeptBefore,
  type NewCard
} from './attention-ledger'
import { readGoalQuietHours, type GoalQuietHours } from './bot-quiet-hours'
import {
  readRhythmPage,
  SLOT_MS,
  slotCounts,
  type RhythmCursors,
  type RhythmSourceFiles
} from './rhythm-sources'

const DAY_MS = 24 * 60 * 60_000
const WINDOW_MS = RHYTHM_LIMITS.windowDays * DAY_MS
const ALERTS_KEPT_MS = 30 * DAY_MS
/** Presence is kept by the quarter hour, coarser than anything else. */
const PRESENCE_MS = 15 * 60_000

export type AttentionState = {
  learnFrom: number
  profile: RhythmProfile | null
  waiting: HeldAlert[]
  wakes: AttentionWake[]
}

type Rhythm = {
  learnFrom: number
  cursors: RhythmCursors
  profile: RhythmProfile | null
  timeZone: string | null
  zoneChangedAt: number | null
}

export class AttentionStore {
  private readonly ledger: AttentionLedger

  private constructor(private readonly db: SyncDatabase) {
    this.ledger = new AttentionLedger(db, (write) => this.transaction(write))
  }

  static open(path: string): AttentionStore {
    const db = openGoalsDatabase(path)
    // What is forgotten is overwritten in the file, not only unlinked from it.
    db.pragma('secure_delete = ON')
    return new AttentionStore(db)
  }

  dispose(): void {
    this.db.close()
  }

  shrinkMemory(): void {
    this.db.pragma('shrink_memory')
  }

  state(): AttentionState {
    const { learnFrom, profile } = this.rhythm()
    return { learnFrom, profile, waiting: this.ledger.waiting(), wakes: this.ledger.wakes() }
  }

  // What is learned

  /** Reads what came since the last time, one page of each source; true while there is more. */
  learn(files: RhythmSourceFiles, timeZone: string, now: number): boolean {
    const { cursors, learnFrom } = this.rhythm()
    const since = Math.max(learnFrom, now - WINDOW_MS)
    const page = readRhythmPage(files, this.db, cursors, since)
    this.transaction(() => {
      const add = this.db.prepare(
        `INSERT INTO attention_signals (kind, slot, offset, count) VALUES (?, ?, ?, ?)
         ON CONFLICT (kind, slot) DO UPDATE SET count = count + excluded.count`
      )
      for (const { kind, slot, offset, count } of slotCounts(page.signals, timeZone)) {
        add.run(kind, slot, offset, count)
      }
      this.db.prepare('UPDATE attention_rhythm SET cursors = ?').run(JSON.stringify(page.cursors))
    })
    return page.more
  }

  /** Works the profile out again from what was read. */
  reckon(timeZone: string, now: number): RhythmProfile {
    return this.transaction(() => {
      this.forgetOld()
      return this.workOut(timeZone, now)
    })
  }

  private workOut(timeZone: string, now: number): RhythmProfile {
    const before = this.rhythm()
    const moved =
      before.timeZone !== null &&
      zoneOffsetMinutes(before.timeZone, now) !== zoneOffsetMinutes(timeZone, now)
    const zoneChangedAt = moved ? now : before.zoneChangedAt
    const profile = computeRhythmProfile({
      signals: {
        active: [...this.moments('active'), ...this.moments('present')],
        decided: this.moments('decided'),
        asked: this.moments('asked'),
        answeredSoon: this.moments('answered_soon')
      },
      timeZone,
      now,
      zoneChangedAt
    })
    this.db
      .prepare('UPDATE attention_rhythm SET profile = ?, time_zone = ?, zone_changed_at = ?')
      .run(JSON.stringify(profile), timeZone, zoneChangedAt)
    return profile
  }

  /** Deletes everything learned and starts over from now. */
  forgetLearned(now: number): void {
    this.transaction(() => {
      this.db.exec('DELETE FROM attention_signals; DELETE FROM attention_alerts;')
      this.db
        .prepare(
          `UPDATE attention_rhythm SET learn_from = ?, cursors = '{}', profile = NULL,
             time_zone = NULL, zone_changed_at = NULL`
        )
        .run(now)
    })
    this.db.pragma('wal_checkpoint(TRUNCATE)')
  }

  notePresence(timeZone: string, now: number): void {
    const slot = Math.floor((Math.floor(now / PRESENCE_MS) * PRESENCE_MS) / SLOT_MS)
    this.db
      .prepare(
        `INSERT INTO attention_signals (kind, slot, offset, count) VALUES ('present', ?, ?, 1)
         ON CONFLICT DO NOTHING`
      )
      .run(slot, zoneOffsetMinutes(timeZone, now))
  }

  /** Deletes when this computer was in use, wherever it was written: its own notes, beside alerts, and in
   *  what was worked out from them. Answers with the profile that is left without them; null when nothing
   *  in it came from there. */
  forgetPresence(timeZone: string, now: number): RhythmProfile | null {
    const profile = this.transaction(() => {
      this.db.exec('UPDATE attention_alerts SET away = NULL WHERE away IS NOT NULL')
      const noted = this.db.prepare("DELETE FROM attention_signals WHERE kind = 'present'").run()
      return Number(noted.changes) > 0 && this.rhythm().profile ? this.workOut(timeZone, now) : null
    })
    this.db.pragma('wal_checkpoint(TRUNCATE)')
    return profile
  }

  // Alerts, counted

  recordAlerts(alerts: readonly PastAlert[]): void {
    this.transaction(() => {
      const add = this.db.prepare(
        `INSERT INTO attention_alerts
           (at, category, blocking, deadline_at, tell_by, owner_asked, quiet_until, away, held)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const alert of alerts) {
        add.run(
          alert.at,
          alert.category,
          alert.blocking,
          alert.deadlineAt ?? null,
          alert.tellBy ?? null,
          Number(alert.ownerAsked === true),
          alert.quietUntil ?? null,
          alert.away === undefined ? null : Number(alert.away),
          Number(alert.held === true)
        )
      }
    })
  }

  /** Counts, once, the alerts from before this computer kept count. None after a forget. */
  recordPastAlerts(files: RhythmSourceFiles, timeZone: string, now: number): void {
    const counted = this.db.prepare('SELECT 1 FROM attention_alerts LIMIT 1').get()
    if (counted || this.rhythm().learnFrom > 0) {
      return
    }
    const span = { since: now - ALERTS_KEPT_MS, until: now }
    this.recordAlerts(readAlertHistory(files, this.db, span, timeZone))
  }

  /** The last days' alerts put through the rules with what is known now. */
  preview(
    settings: AttentionSettings,
    timeZone: string,
    days: number,
    now: number
  ): AttentionReplay {
    const { profile } = this.rhythm()
    const since = now - days * DAY_MS
    return replayAttention({
      alerts: this.alertsSince(since),
      since,
      until: now + 1,
      timeZone,
      settings,
      profileAt: () => profile,
      active: this.moments('active').map(({ at }) => at)
    })
  }

  /** The quiet hours of each bot's running goals. */
  quietHours(): GoalQuietHours[] {
    return readGoalQuietHours(this.db)
  }

  // What waits

  hold(alert: HeldAlert): void {
    this.ledger.hold(alert)
  }

  takeBack(alert: AlertRef, gone: AlertChannels, was?: KeptBefore): void {
    this.ledger.takeBack(alert, gone, was)
  }

  settleAnswered(items: string, now: number): AnsweredAlerts {
    return this.ledger.settleAnswered(items, now)
  }

  giveOut(ids: readonly string[], card: NewCard, items: string, now: number): GivenOut {
    return this.ledger.giveOut(ids, card, items, now)
  }

  delivered(parts: readonly WentOut[]): void {
    this.ledger.delivered(parts)
  }

  settle(refs: readonly AlertRef[]): void {
    this.ledger.settle(refs)
  }

  close(wake: number): void {
    this.ledger.close(wake)
  }

  private rhythm(): Rhythm {
    const row = this.db.prepare('SELECT * FROM attention_rhythm WHERE id = 1').get()
    return {
      learnFrom: Number(row?.learn_from ?? 0),
      cursors: JSON.parse(String(row?.cursors ?? '{}')),
      profile: typeof row?.profile === 'string' ? JSON.parse(row.profile) : null,
      timeZone: typeof row?.time_zone === 'string' ? row.time_zone : null,
      zoneChangedAt: typeof row?.zone_changed_at === 'number' ? row.zone_changed_at : null
    }
  }

  private moments(kind: string): RhythmMoment[] {
    return this.db
      .prepare('SELECT slot, offset, count FROM attention_signals WHERE kind = ? ORDER BY slot')
      .all(kind)
      .map(({ slot, offset, count }) => ({
        at: Number(slot) * SLOT_MS,
        offset: Number(offset),
        count: Number(count)
      }))
  }

  private alertsSince(since: number): PastAlert[] {
    return this.db
      .prepare('SELECT * FROM attention_alerts WHERE at >= ? ORDER BY at')
      .all(since)
      .map(
        (row) =>
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `recordAlerts` writes these columns, from a PastAlert's own fields.
          ({
            at: Number(row.at),
            category: row.category,
            blocking: row.blocking,
            ownerAsked: row.owner_asked === 1,
            quietUntil: row.quiet_until === null ? null : Number(row.quiet_until),
            ...(row.deadline_at === null ? {} : { deadlineAt: Number(row.deadline_at) }),
            ...(row.tell_by === null ? {} : { tellBy: Number(row.tell_by) }),
            ...(row.away === null ? {} : { away: row.away === 1 }),
            held: row.held === 1
          }) as PastAlert
      )
  }

  /** Counted back from the owner's last day here, so weeks away lose nothing of what was learned. */
  private forgetOld(): void {
    const last = this.db
      .prepare("SELECT MAX(slot) AS slot FROM attention_signals WHERE kind IN ('active','present')")
      .get()?.slot
    if (typeof last === 'number') {
      const from = Math.floor((last * SLOT_MS - WINDOW_MS) / SLOT_MS)
      this.db.prepare('DELETE FROM attention_signals WHERE slot < ?').run(from)
    }
    this.db.exec(
      `DELETE FROM attention_alerts
        WHERE at < (SELECT MAX(at) FROM attention_alerts) - ${ALERTS_KEPT_MS}`
    )
  }

  private transaction<T>(write: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = write()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK')
      }
      throw error
    }
  }
}
