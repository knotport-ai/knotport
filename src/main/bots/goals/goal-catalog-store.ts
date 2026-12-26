// The goals themselves and what each one watches.
import { randomUUID } from 'node:crypto'
import type SyncDatabase from '../../sqlite/sync-database'
import { containsSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import { GOAL_CADENCE_DEFAULTS } from '../../../shared/bots/bot-goal-cadence'
import { GOAL_LIMITS, GOAL_TIMES, type Goal, type GoalPatch } from '../../../shared/bots/bot-goals'
import { GoalFindings, type GoalFindingInput } from './goal-findings'
import { goalOf, probeOf, type StoredGoalProbe } from './goal-store-rows'
import { GOAL_REFUSALS, type GoalCreateInput, type GoalOutcome } from './goal-store-types'

export class GoalCatalogStore {
  protected readonly findings: GoalFindings

  protected constructor(protected readonly db: SyncDatabase) {
    this.findings = new GoalFindings(db, this.inTransaction)
  }

  protected readonly inTransaction = <T>(write: () => T): T => this.transaction(write)

  dispose(): void {
    this.db.close()
  }

  shrinkMemory(): void {
    this.db.pragma('shrink_memory')
  }

  protected transaction<T>(write: () => T): T {
    if (this.db.isTransaction) {
      return write()
    }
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

  // Goals

  goal(id: string): Goal | null {
    return this.db.prepare('SELECT * FROM goals WHERE id = ?').all(id).flatMap(goalOf)[0] ?? null
  }

  goals(botId: string, archived = false): Goal[] {
    return this.db
      .prepare(
        `SELECT * FROM goals WHERE bot_id = ? ${archived ? '' : "AND status <> 'archived'"}
         ORDER BY kind = 'default' DESC, created_at, id`
      )
      .all(botId)
      .flatMap(goalOf)
  }

  defaultGoal(botId: string): Goal | null {
    return (
      this.db
        .prepare("SELECT * FROM goals WHERE bot_id = ? AND kind = 'default'")
        .all(botId)
        .flatMap(goalOf)[0] ?? null
    )
  }

  /** Bots with a goal that is on. */
  activeBots(): string[] {
    return this.db
      .prepare("SELECT DISTINCT bot_id FROM goals WHERE status = 'active' ORDER BY bot_id")
      .all()
      .map((row) => String(row.bot_id))
  }

  createGoal(input: GoalCreateInput, now = Date.now()): GoalOutcome {
    const { botId, draft, kind } = input
    if (draft.groupConversationId != null) {
      return { ok: false, refusal: GOAL_REFUSALS.group }
    }
    if (containsSecretLike(`${draft.title}\n${draft.intent}`)) {
      return { ok: false, refusal: GOAL_REFUSALS.secret }
    }
    // An empty watermark would mean "from the beginning": no goal starts with one.
    if (input.probes.some((probe) => !probe.watermark.trim())) {
      return { ok: false, refusal: GOAL_REFUSALS.watermark }
    }
    return this.transaction((): GoalOutcome => {
      const existing = kind === 'default' ? this.defaultGoal(botId) : null
      if (existing) {
        return { ok: true, goal: existing }
      }
      if (this.goals(botId).length >= GOAL_LIMITS.goalsPerBot) {
        return { ok: false, refusal: GOAL_REFUSALS.full }
      }
      const id = `g_${randomUUID()}`
      this.db
        .prepare(
          `INSERT INTO goals (id, bot_id, kind, title, intent, autonomy, status, cadence, scope,
             allowed_actions, group_conversation_id, origin, observe_until, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, NULL, ?, ?, ?, ?)`
        )
        .run(
          id,
          botId,
          kind,
          draft.title,
          draft.intent,
          draft.autonomy,
          JSON.stringify(draft.cadence ?? GOAL_CADENCE_DEFAULTS),
          JSON.stringify(input.scope),
          JSON.stringify([...new Set(draft.allowedActions)]),
          JSON.stringify(input.origin),
          input.calibrates ? now + GOAL_TIMES.calibration : null,
          now,
          now
        )
      for (const probe of input.probes) {
        this.db
          .prepare(
            `INSERT INTO goal_probes
               (id, goal_id, adapter, target, watermark, watermark_at, polled_at, urgent_when)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (goal_id, adapter, target) DO NOTHING`
          )
          .run(
            `b_${randomUUID()}`,
            id,
            probe.adapter,
            JSON.stringify(probe.target),
            probe.watermark,
            now,
            now,
            JSON.stringify(probe.urgentWhen)
          )
      }
      return { ok: true, goal: this.goal(id)! }
    })
  }

  updateGoal(botId: string, goalId: string, patch: GoalPatch, now = Date.now()): GoalOutcome {
    if (containsSecretLike(`${patch.title ?? ''}\n${patch.intent ?? ''}`)) {
      return { ok: false, refusal: GOAL_REFUSALS.secret }
    }
    return this.transaction((): GoalOutcome => {
      const goal = this.goal(goalId)
      if (goal?.botId !== botId) {
        return { ok: false, refusal: GOAL_REFUSALS.gone }
      }
      if (goal.kind === 'default' && patch.status === 'archived') {
        return { ok: false, refusal: GOAL_REFUSALS.defaultGoal }
      }
      this.db
        .prepare(
          `UPDATE goals SET title = ?, intent = ?, autonomy = ?, status = ?, cadence = ?,
             allowed_actions = ?, updated_at = ?, version = version + 1 WHERE id = ?`
        )
        .run(
          patch.title ?? goal.title,
          patch.intent ?? goal.intent,
          patch.autonomy ?? goal.autonomy,
          patch.status ?? goal.status,
          JSON.stringify(patch.cadence ?? goal.cadence),
          JSON.stringify(patch.allowedActions ?? goal.allowedActions),
          now,
          goalId
        )
      return { ok: true, goal: this.goal(goalId)! }
    })
  }

  // Probes

  probes(botId: string, goalId?: string): StoredGoalProbe[] {
    return this.db
      .prepare(
        `SELECT b.* FROM goal_probes b JOIN goals g ON g.id = b.goal_id
          WHERE g.bot_id = ? AND (? IS NULL OR g.id = ?) AND g.status <> 'archived'
          ORDER BY b.id`
      )
      .all(botId, goalId ?? null, goalId ?? null)
      .flatMap(probeOf)
  }

  /** The probes of goals that are on. */
  activeProbes(): (StoredGoalProbe & { botId: string })[] {
    return this.db
      .prepare(
        `SELECT b.*, g.bot_id FROM goal_probes b JOIN goals g ON g.id = b.goal_id
          WHERE g.status = 'active' ORDER BY b.polled_at, b.id`
      )
      .all()
      .flatMap((row) => probeOf(row).map((probe) => ({ ...probe, botId: String(row.bot_id) })))
  }

  /** What a poll found and where it got to, in one write: a crash repeats the poll, and repeating
   *  it adds nothing. */
  recordPoll(
    probeId: string,
    botId: string,
    findings: readonly GoalFindingInput[],
    watermark: string,
    now = Date.now()
  ): number {
    return this.transaction(() => {
      const created = this.findings.recordBatch(botId, findings, now)
      this.db
        .prepare(
          `UPDATE goal_probes SET watermark = ?,
             watermark_at = CASE WHEN watermark = ? THEN watermark_at ELSE ? END,
             polled_at = ?, failures = 0, backoff_until = NULL WHERE id = ?`
        )
        .run(watermark, watermark, now, now, probeId)
      return created
    })
  }

  failPoll(probeId: string, backoffUntil: number, now = Date.now()): void {
    this.db
      .prepare(
        'UPDATE goal_probes SET failures = failures + 1, backoff_until = ?, polled_at = ? WHERE id = ?'
      )
      .run(backoffUntil, now, probeId)
  }
}
