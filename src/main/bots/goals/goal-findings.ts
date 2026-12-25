// Findings: one row per outside fact, however often and by whichever route it arrives. Clustering
// here is by shared reference only; text is never compared.
import { createHash, randomUUID } from 'node:crypto'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  containsSecretLike,
  redactSecretLike
} from '../../../shared/crash-reporting/crash-report-redaction'
import { linkCarriesCredential } from '../../../shared/bots/bot-look-around'
import {
  GOAL_LIMITS,
  type Goal,
  type GoalAudience,
  type GoalFinding,
  type GoalFindingSource
} from '../../../shared/bots/bot-goals'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import { classifyOutgoing } from '../discussions/discussion-disclosure'
import { enforceLiveFindingCap } from './goal-finding-decay'
import { findingOf } from './goal-store-rows'

export type GoalFindingInput = {
  source: GoalFindingSource
  /** The fact's own stable id, as its source names it. */
  key: string
  summary: string
  url?: string
  occurredAt: number
  /** A reference other findings about the same thing share. */
  anchor?: string
  weight: number
  urgentCandidate?: boolean
  audience?: GoalAudience
  goalIds: readonly string[]
}

export type GoalRefusal = { ok: false; refusal: string }
export type GoalFindingOutcome = { ok: true; findingId: string; created: boolean } | GoalRefusal

export type GoalFindingQuery = {
  goalId?: string
  clusterId?: string
  /** Only what this proposal cites. */
  proposalId?: string
  ids?: readonly string[]
  /** Archived ones too. */
  raw?: boolean
  limit?: number
}

export const GOAL_FINDING_REFUSALS = {
  secret: 'That looks like it contains a credential. Leave secrets out of findings.',
  goal: 'That goal is not one of yours, or it has ended.',
  audience: 'That finding came from other sources than the goal may read.',
  unknown: 'No such finding of yours.',
  cluster: 'No such group of findings of yours.'
} as const

export const goalAudience = (goal: Pick<Goal, 'groupConversationId'>): GoalAudience =>
  goal.groupConversationId === null ? 'personal' : `group:${goal.groupConversationId}`

/** The audience is part of the key, so one fact read from two places stays two rows. */
export function goalFindingDedupeKey(
  audience: GoalAudience,
  source: GoalFindingSource,
  key: string
): string {
  return createHash('sha256').update(`${audience}\n${source}\n${key.trim()}`).digest('hex')
}

type GoalAudienceRow = { id: string; audience: string }

export class GoalFindings {
  constructor(
    private readonly db: SyncDatabase,
    private readonly transaction: <T>(write: () => T) => T
  ) {}

  /** Records one finding, or reinforces the one that already says it. A bot's own text is refused
   *  when it carries a secret; a probe's is redacted, since nobody can rewrite it. */
  record(
    botId: string,
    input: GoalFindingInput,
    now: number,
    written: 'probe' | 'bot' = 'probe'
  ): GoalFindingOutcome {
    return this.transaction(() => {
      const outcome = this.recordOne(botId, input, now, written)
      enforceLiveFindingCap(this.db, botId, now)
      return outcome
    })
  }

  recordBatch(botId: string, inputs: readonly GoalFindingInput[], now: number): number {
    return this.transaction(() => {
      const created = inputs.filter((input) => {
        const outcome = this.recordOne(botId, input, now, 'probe')
        return outcome.ok && outcome.created
      }).length
      enforceLiveFindingCap(this.db, botId, now)
      return created
    })
  }

  private recordOne(
    botId: string,
    input: GoalFindingInput,
    now: number,
    written: 'probe' | 'bot'
  ): GoalFindingOutcome {
    const badUrl = input.url !== undefined && linkCarriesCredential(input.url)
    if (
      written === 'bot' &&
      (badUrl || containsSecretLike(`${input.summary}\n${input.key}\n${input.anchor ?? ''}`))
    ) {
      return { ok: false, refusal: GOAL_FINDING_REFUSALS.secret }
    }
    const audience = input.audience ?? 'personal'
    const goals = this.goalsOf(botId, input.goalIds)
    if (goals.length !== new Set(input.goalIds).size) {
      return { ok: false, refusal: GOAL_FINDING_REFUSALS.goal }
    }
    if (goals.some((goal) => goal.audience !== audience)) {
      return { ok: false, refusal: GOAL_FINDING_REFUSALS.audience }
    }
    const summary = inlineUntrusted(redactSecretLike(input.summary), GOAL_LIMITS.summary)
    const dedupeKey = goalFindingDedupeKey(audience, input.source, input.key)
    const clusterId = input.anchor ? this.anchoredCluster(botId, audience, input.anchor, now) : null
    const id = `f_${randomUUID()}`
    const row = this.db
      .prepare(
        `INSERT INTO goal_findings (id, bot_id, source, dedupe_key, cluster_id, summary, url,
           occurred_at, first_seen_at, last_reinforced_at, weight, disclosure, audience,
           urgent_candidate, state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live')
         ON CONFLICT (bot_id, dedupe_key) DO UPDATE SET
           last_reinforced_at = MAX(last_reinforced_at, excluded.last_reinforced_at),
           reinforcements = reinforcements + 1,
           occurred_at = MAX(occurred_at, excluded.occurred_at),
           cluster_id = COALESCE(cluster_id, excluded.cluster_id),
           url = COALESCE(url, excluded.url),
           urgent_candidate = MAX(urgent_candidate, excluded.urgent_candidate),
           state = 'live', archived_at = NULL
         RETURNING id`
      )
      .get(
        id,
        botId,
        input.source,
        dedupeKey,
        clusterId,
        summary,
        input.url && !badUrl ? input.url : null,
        input.occurredAt,
        now,
        now,
        input.weight,
        classifyOutgoing({ text: summary, ledger: [] }).level,
        audience,
        input.urgentCandidate ? 1 : 0
      )
    const findingId = String(row?.id ?? id)
    for (const goal of goals) {
      this.link(goal.id, findingId)
    }
    return { ok: true, findingId, created: findingId === id }
  }

  private goalsOf(botId: string, ids: readonly string[]): GoalAudienceRow[] {
    return this.db
      .prepare(
        `SELECT id, CASE WHEN group_conversation_id IS NULL THEN 'personal'
           ELSE 'group:' || group_conversation_id END AS audience
         FROM goals WHERE bot_id = ? AND status <> 'archived'
           AND id IN (SELECT value FROM json_each(?))`
      )
      .all(botId, JSON.stringify(ids))
      .map((row) => ({ id: String(row.id), audience: String(row.audience) }))
  }

  /** The store refuses a link across audiences too (`goal_finding_links_audience`). */
  private link(goalId: string, findingId: string): void {
    this.db
      .prepare(
        'INSERT INTO goal_finding_links (goal_id, finding_id) VALUES (?, ?) ON CONFLICT DO NOTHING'
      )
      .run(goalId, findingId)
  }

  private anchoredCluster(
    botId: string,
    audience: GoalAudience,
    anchor: string,
    now: number
  ): string {
    const row = this.db
      .prepare(
        `INSERT INTO goal_clusters (id, bot_id, audience, anchor, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (bot_id, audience, anchor) DO UPDATE SET updated_at = excluded.updated_at
         RETURNING id`
      )
      .get(`c_${randomUUID()}`, botId, audience, redactSecretLike(anchor).slice(0, 400), now)
    return String(row?.id)
  }

  /** A triage run joins findings it judged to be one story. All must share an audience. */
  cluster(
    botId: string,
    findingIds: readonly string[],
    into: { clusterId: string } | { title?: string },
    now: number
  ): { ok: true; clusterId: string } | GoalRefusal {
    return this.transaction(() => {
      const findings = this.list(botId, { ids: findingIds, raw: true })
      if (findings.length === 0 || findings.length !== new Set(findingIds).size) {
        return { ok: false as const, refusal: GOAL_FINDING_REFUSALS.unknown }
      }
      const audience = findings[0]!.audience
      if (findings.some((finding) => finding.audience !== audience)) {
        return { ok: false as const, refusal: GOAL_FINDING_REFUSALS.audience }
      }
      let clusterId: string
      if ('clusterId' in into) {
        const kept = this.db
          .prepare('SELECT audience FROM goal_clusters WHERE id = ? AND bot_id = ?')
          .get(into.clusterId, botId)
        if (kept?.audience !== audience) {
          return { ok: false as const, refusal: GOAL_FINDING_REFUSALS.cluster }
        }
        clusterId = into.clusterId
      } else {
        clusterId = `c_${randomUUID()}`
        const title = into.title
          ? inlineUntrusted(redactSecretLike(into.title), GOAL_LIMITS.clusterTitle)
          : null
        this.db
          .prepare(
            'INSERT INTO goal_clusters (id, bot_id, audience, title, updated_at) VALUES (?, ?, ?, ?, ?)'
          )
          .run(clusterId, botId, audience, title, now)
      }
      this.db
        .prepare(
          'UPDATE goal_findings SET cluster_id = ? WHERE id IN (SELECT value FROM json_each(?))'
        )
        .run(clusterId, JSON.stringify(findingIds))
      return { ok: true as const, clusterId }
    })
  }

  list(botId: string, query: GoalFindingQuery = {}): GoalFinding[] {
    const where = ['f.bot_id = ?']
    const params: (string | number)[] = [botId]
    if (!query.raw) {
      where.push("f.state = 'live'")
    }
    if (query.goalId) {
      where.push('f.id IN (SELECT finding_id FROM goal_finding_links WHERE goal_id = ?)')
      params.push(query.goalId)
    }
    if (query.clusterId) {
      where.push('f.cluster_id = ?')
      params.push(query.clusterId)
    }
    if (query.proposalId) {
      where.push('f.id IN (SELECT finding_id FROM goal_proposal_evidence WHERE proposal_id = ?)')
      params.push(query.proposalId)
    }
    if (query.ids) {
      where.push('f.id IN (SELECT value FROM json_each(?))')
      params.push(JSON.stringify(query.ids))
    }
    params.push(Math.min(query.limit ?? 200, 500))
    return this.db
      .prepare(
        `SELECT f.* FROM goal_findings f WHERE ${where.join(' AND ')}
         ORDER BY f.last_reinforced_at DESC, f.occurred_at DESC, f.id LIMIT ?`
      )
      .all(...params)
      .flatMap(findingOf)
  }

  /** Live findings of active goals no triage run has seen, strongest first. Each audience is handed
   *  over on its own, so a run never holds two at once. */
  pending(botId: string, audience: GoalAudience = 'personal'): GoalFinding[] {
    return this.db
      .prepare(
        `SELECT f.* FROM goal_findings f
          WHERE f.bot_id = ? AND f.state = 'live' AND f.triaged_at IS NULL AND f.audience = ?
            AND EXISTS (SELECT 1 FROM goal_finding_links l JOIN goals g ON g.id = l.goal_id
              WHERE l.finding_id = f.id AND g.status = 'active')
          ORDER BY f.urgent_candidate DESC, f.weight DESC, f.occurred_at DESC, f.id LIMIT ?`
      )
      .all(botId, audience, GOAL_LIMITS.triageFindings)
      .flatMap(findingOf)
  }

  goalIdsOf(findingIds: readonly string[]): Record<string, string[]> {
    const goals: Record<string, string[]> = {}
    const rows = this.db
      .prepare(
        `SELECT goal_id, finding_id FROM goal_finding_links
          WHERE finding_id IN (SELECT value FROM json_each(?)) ORDER BY goal_id`
      )
      .all(JSON.stringify(findingIds))
    for (const row of rows) {
      ;(goals[String(row.finding_id)] ??= []).push(String(row.goal_id))
    }
    return goals
  }

  markTriaged(findingIds: readonly string[], now: number): void {
    this.db
      .prepare(
        'UPDATE goal_findings SET triaged_at = ? WHERE id IN (SELECT value FROM json_each(?))'
      )
      .run(now, JSON.stringify(findingIds))
  }

  weaken(clusterId: string): void {
    this.db
      .prepare('UPDATE goal_findings SET weight = weight * 0.5 WHERE cluster_id = ?')
      .run(clusterId)
  }
}
