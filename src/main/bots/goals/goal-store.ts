// Every bot's goals on this host (bot-goals.sqlite). Runs only in the bots DB worker; the main side
// reaches it through goal-store-ops.ts. A refusal a caller should read comes back as a value.
import SyncDatabase from '../../sqlite/sync-database'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import { ensureIncrementalAutoVacuum } from '../../sqlite/incremental-auto-vacuum'
import type { Goal, GoalPatch } from '../../../shared/bots/bot-goals'
import type { GoalFeedbackActor } from './goal-feedback'
import type { GoalRefusal } from './goal-findings'
import { goalProposalKey, type GoalProposalInput, type GoalProposalSource } from './goal-proposals'
import type { StoredGoalProposal } from './goal-proposal-row'
import { OPEN_PROPOSALS } from './goal-proposal-lifecycle'
import { GoalPlanStore } from './goal-plan-store'
import { GoalRuns } from './goal-runs'
import { migrateGoals } from './goal-store-schema'
import type { GoalCreateInput, GoalOutcome } from './goal-store-types'
import { GoalSuggestions, type GoalSuggestionInput } from './goal-suggestions'
import { GOAL_SUGGESTION_REFUSALS } from './goal-store-types'

/** A Look around suggestion that is still open, as its proposal says it. */
export type GoalCarriedSuggestion = {
  said: Pick<GoalProposalInput, 'title' | 'why' | 'ask'>
  suggestion: NonNullable<GoalProposalSource['suggestion']>
}

export class GoalStore extends GoalPlanStore {
  private readonly suggestions: GoalSuggestions
  private readonly runs: GoalRuns

  private constructor(db: SyncDatabase) {
    super(db)
    this.suggestions = new GoalSuggestions(db, this.inTransaction)
    this.runs = new GoalRuns(db)
  }

  static open(path: string): GoalStore {
    const db = new SyncDatabase(path)
    try {
      ensureIncrementalAutoVacuum(db, { allowVacuumConversion: false })
      db.pragma('busy_timeout = 5000')
      db.pragma('foreign_keys = ON')
      if (migrateGoals(db) === 'read-only') {
        throw new Error('A newer Knotport changed this computer’s goals. Update to use them.')
      }
      if (path !== ':memory:') {
        db.pragma('journal_mode = WAL')
        hardenSqliteDatabaseFiles(path)
      }
      return new GoalStore(db)
    } catch (error) {
      db.close()
      throw error
    }
  }

  // Suggestions and feedback

  suggestGoal(botId: string, input: GoalSuggestionInput, now = Date.now()) {
    return this.suggestions.add(botId, input, now)
  }

  listSuggestions(botId: string) {
    return this.suggestions.list(botId)
  }

  suggestion(botId: string, id: string) {
    const suggestion = this.suggestions.get(id)
    return suggestion?.botId === botId ? suggestion : null
  }

  summary(botId: string) {
    return this.suggestions.summary(botId)
  }

  dismissedSuggestionTitles(botId: string) {
    return this.suggestions.dismissedTitles(botId)
  }

  /** The owner's yes: the goal is made or changed and the suggestion closed in one write, so a yes
   *  from two devices makes one goal. */
  confirmSuggestion(
    botId: string,
    id: string,
    act: { create: GoalCreateInput } | { goalId: string; patch: GoalPatch },
    now = Date.now()
  ): GoalOutcome {
    return this.transaction((): GoalOutcome => {
      if (this.suggestion(botId, id)?.state !== 'open') {
        return { ok: false, refusal: GOAL_SUGGESTION_REFUSALS.gone }
      }
      const outcome =
        'create' in act
          ? this.createGoal(act.create, now)
          : this.updateGoal(botId, act.goalId, act.patch, now)
      if (outcome.ok) {
        this.suggestions.resolve(id, 'enabled', now)
      }
      return outcome
    })
  }

  dismissSuggestion(
    botId: string,
    id: string,
    actor: GoalFeedbackActor,
    now = Date.now()
  ): { ok: true } | GoalRefusal {
    return this.transaction(() => {
      const suggestion = this.suggestion(botId, id)
      if (!suggestion || !this.suggestions.resolve(id, 'dismissed', now)) {
        return { ok: false as const, refusal: GOAL_SUGGESTION_REFUSALS.gone }
      }
      this.feedback.add(
        { botId, goalId: null, kind: 'dismissed_suggestion', title: suggestion.title, actor },
        now
      )
      return { ok: true as const }
    })
  }

  owedFeedback(botId: string) {
    return this.feedback.owed(botId)
  }

  feedbackConsolidated(ids: readonly number[]): void {
    this.feedback.consolidated(ids)
  }

  /** Makes a bot's default goal from its Look around, with what was open and what was dismissed, in
   *  one write: false when it already has one, so nothing is carried over twice. */
  migrateDefaultGoal(
    input: GoalCreateInput & { status: Goal['status'] },
    carried: {
      open: readonly GoalCarriedSuggestion[]
      dismissed: readonly { title: string; at: number }[]
    },
    now = Date.now()
  ): boolean {
    return this.transaction(() => {
      if (this.defaultGoal(input.botId)) {
        return false
      }
      const made = this.createGoal(input, now)
      if (!made.ok) {
        return false
      }
      const { goal } = made
      for (const entry of carried.dismissed) {
        this.feedback.add(
          {
            botId: input.botId,
            goalId: goal.id,
            kind: 'not_now',
            title: entry.title,
            proposalKey: goalProposalKey(
              goal.id,
              { clusterId: null, title: entry.title },
              'suggest'
            ),
            actor: { kind: 'owner', device: 'desktop' }
          },
          entry.at
        )
      }
      for (const { said, suggestion } of carried.open) {
        this.proposals.draft(
          goal,
          {
            ...said,
            goalId: goal.id,
            actionKind: 'suggest',
            urgency: 'digest',
            evidence: []
          },
          now,
          { suggestion }
        )
      }
      if (input.status !== goal.status) {
        this.updateGoal(input.botId, goal.id, { status: input.status }, now)
      }
      return true
    })
  }

  /** Names each suggestion on the proposal an older Knotport made of it, which did not say which it
   *  was: one with no evidence, as only a look's has none, that says the very same word for word. */
  adoptSuggestions(botId: string, open: readonly GoalCarriedSuggestion[]): void {
    const goal = this.defaultGoal(botId)
    if (!goal) {
      return
    }
    this.transaction(() => {
      for (const { said, suggestion } of open) {
        this.db
          .prepare(
            `UPDATE goal_proposals SET suggestion_id = ?
              WHERE goal_id = ? AND suggestion_id IS NULL AND action_kind = 'suggest'
                AND state IN ${OPEN_PROPOSALS} AND title = ? AND why = ? AND ask = ?
                AND id NOT IN (SELECT proposal_id FROM goal_proposal_evidence)`
          )
          .run(suggestion.id, goal.id, said.title, said.why, said.ask)
      }
    })
  }

  /** The open proposal that mirrors this very Look around suggestion, whatever others are called. */
  proposalOfSuggestion(botId: string, suggestionId: string): StoredGoalProposal | null {
    return this.proposals.ofSuggestion(botId, suggestionId)
  }

  // Runs and digests

  beginTriage(run: Parameters<GoalRuns['begin']>[0]): void {
    this.runs.begin(run)
  }

  endTriage(sessionId: string, now: number, error?: string): void {
    this.runs.end(sessionId, now, error)
  }

  triageRunsSince(botId: string, since: number) {
    return this.runs.since(botId, since)
  }

  /** How the bot's runs have gone lately. */
  triageRecord(botId: string) {
    return this.runs.record(botId)
  }

  closeAbandoned(now = Date.now()) {
    return this.runs.closeAbandoned(now)
  }

  claimDigest(botId: string, slot: string, now = Date.now()) {
    return this.runs.claimDigest(botId, slot, now)
  }

  unsentDigests(botId: string) {
    return this.runs.unsentDigests(botId)
  }

  botsWithUnsentDigests(): string[] {
    return this.runs.botsWithUnsentDigests()
  }

  digestBegun(botId: string, slot: string): boolean {
    return this.runs.digestBegun(botId, slot)
  }

  digestDelivered(id: string, now = Date.now()): void {
    this.runs.digestDelivered(id, now)
  }

  /** Actions taken unasked since the last digest that went out. */
  autoHandled(botId: string): { title: string }[] {
    return this.runs.autoHandled(botId)
  }

  forgetBot(botId: string): void {
    this.transaction(() => {
      for (const table of [
        'goals',
        'goal_findings',
        'goal_clusters',
        'goal_feedback',
        'goal_suggestions',
        'goal_digests',
        'goal_triage_runs',
        'goal_rollups',
        'goal_rollup_triages',
        'goal_plans'
      ]) {
        this.db.prepare(`DELETE FROM ${table} WHERE bot_id = ?`).run(botId)
      }
    })
  }
}
