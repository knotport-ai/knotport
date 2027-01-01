// Goals a bot suggests or its owner asked for, waiting for the owner's yes. One dismissed is never
// offered again.
import { createHash, randomUUID } from 'node:crypto'
import type SyncDatabase from '../../sqlite/sync-database'
import { containsSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import { suggestionTitleKey } from '../../../shared/bots/bot-look-around'
import {
  GOAL_LIMITS,
  GOAL_TIMES,
  type GoalSuggestion,
  type GoalSuggestionDraft,
  type GoalSuggestionOrigin
} from '../../../shared/bots/bot-goals'
import type { BotGoalsSummary } from '../../../shared/bots/bot-goal-views'
import { OPEN_PROPOSALS } from './goal-proposal-lifecycle'
import type { GoalRefusal } from './goal-findings'
import { suggestionOf } from './goal-store-rows'
import { GOAL_SUGGESTION_REFUSALS } from './goal-store-types'

export type GoalSuggestionInput = {
  title: string
  intent: string
  preview: string
  draft: GoalSuggestionDraft
  origin: GoalSuggestionOrigin
}

/** The same title over the same sources is the same suggestion; a change is one per goal and patch. */
export function goalSuggestionKey(input: Pick<GoalSuggestionInput, 'title' | 'draft'>): string {
  const about =
    input.draft.kind === 'change'
      ? `change\n${input.draft.goalId}\n${JSON.stringify(input.draft.patch)}`
      : `${suggestionTitleKey(input.title)}\n${input.draft.goal.probes
          .map((probe) => `${probe.adapter}:${JSON.stringify(probe.target)}`)
          .toSorted()
          .join('\n')}`
  return createHash('sha256').update(about).digest('hex')
}

export class GoalSuggestions {
  constructor(
    private readonly db: SyncDatabase,
    private readonly transaction: <T>(write: () => T) => T
  ) {}

  add(
    botId: string,
    input: GoalSuggestionInput,
    now: number
  ): { ok: true; suggestion: GoalSuggestion; created: boolean } | GoalRefusal {
    if (containsSecretLike(`${input.title}\n${input.intent}\n${input.preview}`)) {
      return { ok: false, refusal: GOAL_SUGGESTION_REFUSALS.secret }
    }
    return this.transaction(() => {
      const refuse = (refusal: string): GoalRefusal => ({ ok: false, refusal })
      const key = goalSuggestionKey(input)
      const earlier = this.db
        .prepare('SELECT * FROM goal_suggestions WHERE bot_id = ? AND suggestion_key = ?')
        .all(botId, key)
        .flatMap(suggestionOf)[0]
      // The owner asking for it in chat outranks an earlier dismissal; a bot's own offer never does.
      const asked = input.origin === 'chat' || input.origin === 'item'
      if (earlier?.state === 'open') {
        return { ok: true as const, suggestion: earlier, created: false }
      }
      if (earlier && !asked) {
        return refuse(
          earlier.state === 'dismissed'
            ? GOAL_SUGGESTION_REFUSALS.dismissed
            : GOAL_SUGGESTION_REFUSALS.exists
        )
      }
      if (
        input.origin === 'shelf' &&
        this.list(botId).filter((entry) => entry.origin === 'shelf').length >=
          GOAL_LIMITS.shelfSuggestions
      ) {
        return refuse(GOAL_SUGGESTION_REFUSALS.shelfFull)
      }
      if (input.origin === 'pattern' && this.offeredPatternSince(botId, now)) {
        return refuse(GOAL_SUGGESTION_REFUSALS.tooSoon)
      }
      const row = this.db
        .prepare(
          `INSERT INTO goal_suggestions
             (id, bot_id, suggestion_key, title, intent, preview, draft, origin, state, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
           ON CONFLICT (bot_id, suggestion_key) DO UPDATE SET state = 'open', resolved_at = NULL,
             intent = excluded.intent, preview = excluded.preview, draft = excluded.draft,
             origin = excluded.origin, created_at = excluded.created_at
           RETURNING id`
        )
        .get(
          `s_${randomUUID()}`,
          botId,
          key,
          input.title,
          input.intent,
          input.preview,
          JSON.stringify(input.draft),
          input.origin,
          now
        )
      return { ok: true as const, suggestion: this.get(String(row?.id))!, created: true }
    })
  }

  private offeredPatternSince(botId: string, now: number): boolean {
    return (
      this.db
        .prepare(
          "SELECT 1 AS found FROM goal_suggestions WHERE bot_id = ? AND origin = 'pattern' AND created_at > ?"
        )
        .get(botId, now - GOAL_TIMES.patternSuggestion) !== undefined
    )
  }

  get(id: string): GoalSuggestion | null {
    return (
      this.db
        .prepare('SELECT * FROM goal_suggestions WHERE id = ?')
        .all(id)
        .flatMap(suggestionOf)[0] ?? null
    )
  }

  list(botId: string): GoalSuggestion[] {
    return this.db
      .prepare(
        "SELECT * FROM goal_suggestions WHERE bot_id = ? AND state = 'open' ORDER BY created_at DESC, id"
      )
      .all(botId)
      .flatMap(suggestionOf)
  }

  /** What a bot's activity says of its goals. */
  summary(botId: string): BotGoalsSummary {
    const row = this.db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM goals WHERE bot_id = ? AND status = 'active') AS active,
           (SELECT COUNT(*) FROM goal_suggestions WHERE bot_id = ? AND state = 'open') AS suggestions,
           COUNT(p.id) AS proposals, MAX(p.presented_at) AS newest
         FROM goal_proposals p JOIN goals g ON g.id = p.goal_id
          WHERE g.bot_id = ? AND g.status <> 'archived' AND p.state = 'presented'`
      )
      .get(botId, botId, botId)
    return {
      active: Number(row?.active ?? 0),
      proposals: Number(row?.proposals ?? 0),
      ...(row?.newest == null ? {} : { newestProposalAt: Number(row.newest) }),
      suggestions: Number(row?.suggestions ?? 0)
    }
  }

  /** Each goal's proposals not yet answered, and the ones among them in front of the owner, however many
   *  there are. A goal with none is absent. */
  openProposals(botId: string): { goalId: string; open: number; presented: number }[] {
    return this.db
      .prepare(
        `SELECT p.goal_id, COUNT(*) AS open, SUM(p.state = 'presented') AS presented
         FROM goal_proposals p JOIN goals g ON g.id = p.goal_id
         WHERE g.bot_id = ? AND p.state IN ${OPEN_PROPOSALS} GROUP BY p.goal_id`
      )
      .all(botId)
      .map((row) => ({
        goalId: String(row.goal_id),
        open: Number(row.open),
        presented: Number(row.presented)
      }))
  }

  dismissedTitles(botId: string): string[] {
    return this.db
      .prepare(
        "SELECT title FROM goal_suggestions WHERE bot_id = ? AND state = 'dismissed' ORDER BY resolved_at DESC LIMIT 100"
      )
      .all(botId)
      .map((row) => String(row.title))
  }

  resolve(id: string, to: 'enabled' | 'dismissed', now: number): boolean {
    return (
      this.db
        .prepare(
          "UPDATE goal_suggestions SET state = ?, resolved_at = ? WHERE id = ? AND state = 'open'"
        )
        .run(to, now, id).changes > 0
    )
  }
}
