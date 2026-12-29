// Proposals: what a goal brings its owner. Each state change is one transaction, and one story is
// proposed once per kind of action.
import { createHash, randomUUID } from 'node:crypto'
import type SyncDatabase from '../../sqlite/sync-database'
import { containsSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import { suggestionTitleKey } from '../../../shared/bots/bot-look-around'
import {
  effectiveGoalAutonomy,
  GOAL_LIMITS,
  GOAL_TIMES,
  type Goal,
  type GoalActionKind,
  type GoalAllowedAction,
  type GoalFinding,
  type GoalProposalState,
  type GoalUrgency
} from '../../../shared/bots/bot-goals'
import { goalBlastRadius } from './goal-blast-radius'
import { goalProposalScope } from './goal-proposal-scope'
import { probeOf } from './goal-store-rows'
import { goalAudience, type GoalFindings, type GoalRefusal } from './goal-findings'
import { GoalProposalLifecycle, OPEN_PROPOSALS, SELECT_PROPOSALS } from './goal-proposal-lifecycle'
import { proposalOf, type StoredGoalProposal } from './goal-proposal-row'
import { GOAL_PROPOSAL_REFUSALS } from './goal-store-types'

export type GoalProposalInput = {
  goalId: string
  title: string
  why: string
  ask: string
  actionKind: GoalActionKind
  /** The repository or place its work goes to; the host checks it against the goal's scope. */
  target?: string
  /** A reversible action the goal's owner ticked, taken without asking. */
  autoAction?: GoalAllowedAction
  urgency: GoalUrgency
  evidence: readonly string[]
}

/** Where a proposal comes from: the run that drafts it, or a look's suggestion that it mirrors. */
export type GoalProposalSource = {
  sessionId?: string
  suggestion?: { id: string; link?: string }
}

export type GoalProposalOutcome =
  | { ok: true; proposal: StoredGoalProposal; created: boolean }
  | GoalRefusal

export function goalProposalKey(
  goalId: string,
  about: { clusterId: string | null; title: string },
  actionKind: GoalActionKind
): string {
  return createHash('sha256')
    .update(`${goalId}\n${about.clusterId ?? suggestionTitleKey(about.title)}\n${actionKind}`)
    .digest('hex')
}

/** What the evidence is worth: its strongest finding, nudged up by each other one. */
export function goalProposalRank(evidence: readonly Pick<GoalFinding, 'weight'>[]): number {
  const weights = evidence.map((finding) => finding.weight).toSorted((a, b) => b - a)
  return weights.reduce((sum, weight, index) => sum + (index === 0 ? weight : weight * 0.1), 0)
}

export class GoalProposals extends GoalProposalLifecycle {
  constructor(
    db: SyncDatabase,
    transaction: <T>(write: () => T) => T,
    private readonly findings: GoalFindings
  ) {
    super(db, transaction)
  }

  list(
    botId: string,
    query: {
      goalId?: string
      ids?: readonly string[]
      digestId?: string
      states?: readonly GoalProposalState[]
      since?: number
      limit?: number
    } = {}
  ): StoredGoalProposal[] {
    const where = ['g.bot_id = ?']
    const params: (string | number)[] = [botId]
    if (query.goalId) {
      where.push('p.goal_id = ?')
      params.push(query.goalId)
    }
    if (query.ids) {
      where.push('p.id IN (SELECT value FROM json_each(?))')
      params.push(JSON.stringify(query.ids))
    }
    if (query.digestId) {
      where.push('p.digest_id = ?')
      params.push(query.digestId)
    }
    if (query.states) {
      where.push('p.state IN (SELECT value FROM json_each(?))')
      params.push(JSON.stringify(query.states))
    }
    if (query.since !== undefined) {
      where.push('COALESCE(p.resolved_at, p.created_at) >= ?')
      params.push(query.since)
    }
    params.push(Math.min(query.limit ?? 100, 500))
    return this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE ${where.join(' AND ')} ORDER BY p.rank DESC, p.created_at, p.id LIMIT ?`
      )
      .all(...params)
      .flatMap(proposalOf)
  }

  evidence(proposalId: string): string[] {
    return this.db
      .prepare('SELECT finding_id FROM goal_proposal_evidence WHERE proposal_id = ? ORDER BY 1')
      .all(proposalId)
      .map((row) => String(row.finding_id))
  }

  /** A look's suggestion cites its link instead of findings. */
  draft(
    goal: Goal | null,
    input: GoalProposalInput,
    now: number,
    from: GoalProposalSource = {}
  ): GoalProposalOutcome {
    const refuse = (refusal: string): GoalRefusal => ({ ok: false, refusal })
    if (!goal || goal.status !== 'active') {
      return refuse(GOAL_PROPOSAL_REFUSALS.goal)
    }
    if (containsSecretLike(`${input.title}\n${input.why}\n${input.ask}`)) {
      return refuse(GOAL_PROPOSAL_REFUSALS.secret)
    }
    if (
      input.autoAction &&
      (effectiveGoalAutonomy(goal, now).effective !== 'auto_safe' ||
        !goal.allowedActions.includes(input.autoAction))
    ) {
      return refuse(GOAL_PROPOSAL_REFUSALS.autoAction)
    }
    const ids = [...new Set(input.evidence)].slice(0, GOAL_LIMITS.evidence)
    if (ids.length === 0 && !from.suggestion) {
      return refuse(GOAL_PROPOSAL_REFUSALS.evidence)
    }
    return this.transaction((): GoalProposalOutcome => {
      const evidence = this.findings.list(goal.botId, { ids, raw: true })
      if (
        evidence.length !== ids.length ||
        evidence.some((finding) => finding.audience !== goalAudience(goal))
      ) {
        return refuse(GOAL_PROPOSAL_REFUSALS.unknownEvidence)
      }
      const radius = goalBlastRadius(goal, input.actionKind, input.target)
      if (!radius.ok) {
        return radius
      }
      const mirrored = from.suggestion && this.ofSuggestion(goal.botId, from.suggestion.id)
      if (mirrored) {
        // Suggested again, in other words even: the one that mirrors it still does.
        return { ok: true, proposal: mirrored, created: false }
      }
      const clusterId = evidence.find((finding) => finding.clusterId !== null)?.clusterId ?? null
      const key = goalProposalKey(goal.id, { clusterId, title: input.title }, input.actionKind)
      const scopeKey = goalProposalScope(goal, this.watchedBy(goal.id), {
        where: radius.blastRadius.where,
        actionKind: input.actionKind,
        ...(input.target ? { target: input.target } : {}),
        ...(from.suggestion?.link ? { link: from.suggestion.link } : {})
      })
      const earlier = this.db
        .prepare(`${SELECT_PROPOSALS} WHERE p.goal_id = ? AND p.proposal_key = ?`)
        .all(goal.id, key)
        .flatMap(proposalOf)[0]
      if (earlier && ['candidate', 'queued', 'presented'].includes(earlier.state)) {
        this.cite(goal.id, earlier.id, ids, now)
        // Its title alone does not make it the same. It is on the same thing, or says the very same.
        const same =
          scopeKey === null
            ? earlier.why === input.why && earlier.ask === input.ask
            : earlier.scopeKey === scopeKey
        if (from.suggestion && same) {
          this.mirror(earlier.id, from.suggestion.id)
        }
        return { ok: true, proposal: this.get(earlier.id)!, created: false }
      }
      if (earlier && now - (earlier.resolvedAt ?? earlier.createdAt) < GOAL_TIMES.notNow) {
        if (earlier.state === 'declined') {
          return refuse(GOAL_PROPOSAL_REFUSALS.declined)
        }
        // Another bot's proposal of the same thing was taken up in its place.
        const covered = earlier.state === 'withdrawn' && earlier.mergedInto !== null
        if (covered || earlier.state === 'accepted' || earlier.state === 'done') {
          return refuse(GOAL_PROPOSAL_REFUSALS.handled)
        }
      }
      if (this.passedOn(goal.id, key, now)) {
        return refuse(GOAL_PROPOSAL_REFUSALS.declined)
      }
      if (from.sessionId && !this.takeRunSlot(from.sessionId)) {
        return refuse(GOAL_PROPOSAL_REFUSALS.full)
      }
      if (earlier) {
        this.db.prepare('DELETE FROM goal_proposals WHERE id = ?').run(earlier.id)
      }
      const id = `p_${randomUUID()}`
      this.db
        .prepare(
          `INSERT INTO goal_proposals (id, goal_id, cluster_id, proposal_key, title, why, ask,
             action_kind, auto_action, blast_radius, scope_key, suggestion_id, urgency, rank, state,
             expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          goal.id,
          clusterId,
          key,
          input.title,
          input.why,
          input.ask,
          input.actionKind,
          input.autoAction ?? null,
          JSON.stringify(radius.blastRadius),
          scopeKey,
          from.suggestion?.id ?? null,
          input.urgency,
          goalProposalRank(evidence),
          input.urgency === 'urgent' ? 'candidate' : 'queued',
          input.urgency === 'urgent' ? now + GOAL_TIMES.urgentFreshness : null,
          now
        )
      this.cite(goal.id, id, ids, now)
      return { ok: true, proposal: this.get(id)!, created: true }
    })
  }

  /** The open proposal that mirrors a look's suggestion. */
  ofSuggestion(botId: string, suggestionId: string): StoredGoalProposal | null {
    return (
      this.db
        .prepare(
          `${SELECT_PROPOSALS} WHERE g.bot_id = ? AND p.suggestion_id = ?
             AND p.state IN ${OPEN_PROPOSALS} ORDER BY p.created_at DESC, p.id LIMIT 1`
        )
        .all(botId, suggestionId)
        .flatMap(proposalOf)[0] ?? null
    )
  }

  private mirror(id: string, suggestionId: string): void {
    this.db
      .prepare('UPDATE goal_proposals SET suggestion_id = ? WHERE id = ?')
      .run(suggestionId, id)
  }

  private watchedBy(goalId: string) {
    return this.db
      .prepare('SELECT * FROM goal_probes WHERE goal_id = ?')
      .all(goalId)
      .flatMap(probeOf)
  }

  /** Said about the same story before, even where its proposal is gone or was another surface's. */
  private passedOn(goalId: string, key: string, now: number): boolean {
    return (
      this.db
        .prepare(
          `SELECT 1 AS found FROM goal_feedback WHERE goal_id = ? AND proposal_key = ?
             AND kind IN ('not_now','less_like_this') AND at > ? LIMIT 1`
        )
        .get(goalId, key, now - GOAL_TIMES.notNow) !== undefined
    )
  }

  /** Being cited reinforces a finding, so evidence outlives unrelated ones. */
  private cite(goalId: string, id: string, findingIds: readonly string[], now: number): void {
    const cited = JSON.stringify(findingIds)
    this.db
      .prepare(
        `INSERT INTO goal_proposal_evidence (proposal_id, finding_id)
         SELECT ?, value FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`
      )
      .run(id, cited)
    this.db
      .prepare(
        `INSERT INTO goal_finding_links (goal_id, finding_id)
         SELECT ?, value FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`
      )
      .run(goalId, cited)
    this.db
      .prepare(
        `UPDATE goal_findings SET last_reinforced_at = MAX(last_reinforced_at, ?),
           state = 'live', archived_at = NULL WHERE id IN (SELECT value FROM json_each(?))`
      )
      .run(now, cited)
  }

  /** A session with no run recorded (an ordinary chat) has no per-run limit. */
  private takeRunSlot(sessionId: string): boolean {
    const run = this.db
      .prepare('SELECT proposals_out FROM goal_triage_runs WHERE session_id = ?')
      .get(sessionId)
    if (!run) {
      return true
    }
    if (Number(run.proposals_out) >= GOAL_LIMITS.proposalsPerRun) {
      return false
    }
    this.db
      .prepare('UPDATE goal_triage_runs SET proposals_out = proposals_out + 1 WHERE session_id = ?')
      .run(sessionId)
    return true
  }
}
