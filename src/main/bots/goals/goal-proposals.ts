// Proposals: what a goal brings its owner. Each state change is one transaction, and one story is
// proposed once per kind of action.
import { randomUUID } from 'node:crypto'
import type SyncDatabase from '../../sqlite/sync-database'
import { containsSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import {
  effectiveGoalAutonomy,
  GOAL_LIMITS,
  GOAL_TIMES,
  type Goal,
  type GoalActionKind,
  type GoalAllowedAction,
  type GoalFinding,
  type GoalProposalState,
  type GoalUrgency,
  type GoalWorkKind
} from '../../../shared/bots/bot-goals'
import { NO_ITEMS, type ActiveWork } from './goal-active-work'
import { goalBlastRadius } from './goal-blast-radius'
import type { CiSightings } from './goal-ci-target'
import { goalAudience, type GoalFindings, type GoalRefusal } from './goal-findings'
import { pagesOf, type OpenItems } from './goal-open-item'
import {
  isOpenProposal,
  proposalOf,
  SELECT_PROPOSALS,
  type StoredGoalProposal
} from './goal-proposal-row'
import { goalProposalScope } from './goal-proposal-scope'
import { saysJustThis, type SeenLink } from './goal-proposal-targets'
import { workKindOf, type Sighting, type Work } from './goal-same-work'
import { GOAL_PROPOSAL_REFUSALS } from './goal-store-types'
import { isOneThing } from './goal-target'
import { goalProposalKey, goalStoryKey, GoalTellings } from './goal-tellings'

export type GoalProposalInput = {
  goalId: string
  title: string
  why: string
  ask: string
  actionKind: GoalActionKind
  /** The kind of work it asks for, where its bot said so. */
  workKind?: GoalWorkKind
  /** The repository or place its work goes to; the host checks it against the goal's scope. */
  target?: string
  /** A reversible action the goal's owner ticked, taken without asking. */
  autoAction?: GoalAllowedAction
  urgency: GoalUrgency
  evidence: readonly string[]
}

/** What the host found out about a draft outside the goal store. */
export type GoalDraftFacts = {
  /** The bot that is to start on it, already checked; unset, the bot that proposes it. */
  assigneeBotId?: string
  /** By link, what it is about where the address alone doesn't say, and when that was. */
  targets?: CiSightings
  openItems?: OpenItems
}

/** Where a proposal comes from: the run that drafts it, or a look's suggestion that it mirrors. */
export type GoalProposalSource = GoalDraftFacts & {
  sessionId?: string
  /** Whether whoever drafts it can still be told of open work that may cover it, and has not been. */
  tellsBeside?: boolean
  /** `replaces`: the suggestion it was listed as before, saying something else. */
  suggestion?: { id: string; link?: string; replaces?: string }
}

export type GoalProposalOutcome =
  | { ok: true; proposal: StoredGoalProposal; created: boolean }
  /** `taken`: what already covers it. `beside`: open work that may, told only to one who asked for that. */
  | (GoalRefusal & { taken?: ActiveWork; beside?: ActiveWork[] })

/** What the evidence is worth: its strongest finding, nudged up by each other one. */
export function goalProposalRank(evidence: readonly Pick<GoalFinding, 'weight'>[]): number {
  const weights = evidence.map((finding) => finding.weight).toSorted((a, b) => b - a)
  return weights.reduce((sum, weight, index) => sum + (index === 0 ? weight : weight * 0.1), 0)
}

export class GoalProposals extends GoalTellings {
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
    if (input.autoAction && from.assigneeBotId && from.assigneeBotId !== goal.botId) {
      return refuse(GOAL_PROPOSAL_REFUSALS.autoAssigned)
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
      const work: Work = {
        title: input.title,
        actionKind: input.actionKind,
        workKind: input.workKind ?? workKindOf(input.actionKind, input.title),
        assigneeBotId: from.assigneeBotId !== goal.botId ? (from.assigneeBotId ?? null) : null
      }
      const clusterId = evidence.find((finding) => finding.clusterId !== null)?.clusterId ?? null
      const story = goalStoryKey(goal.id, { clusterId, title: input.title }, input.actionKind)
      const link = from.suggestion?.link
      const cited = evidence.map(({ url }) => url)
      const scopeKey = goalProposalScope(
        goal,
        this.watchedBy(goal.id),
        {
          where: radius.blastRadius.where,
          actionKind: input.actionKind,
          cited,
          ...(input.target ? { target: input.target } : {}),
          ...(link ? { link } : {})
        },
        from.targets
      )
      const urls = isOneThing(scopeKey) ? (link ? [link] : cited.flatMap((url) => url ?? [])) : []
      const links = urls.map((url): SeenLink => ({
        url,
        at: from.targets?.[url]?.at ?? null,
        botId: goal.botId
      }))
      // A failure is as old as its runs say, however late it is read.
      const times = links.flatMap(({ at }) => at ?? [])
      const sighting: Sighting = { scopeKey, seenAt: times.length > 0 ? Math.max(...times) : now }
      const tellings = this.tellings(goal.id, story, sighting, work)
      const says = { ...work, why: input.why, ask: input.ask, scopeKey }
      const before = from.suggestion
        ? this.unseenBefore(goal, from.suggestion, { ...work, ...sighting }, tellings)
        : []
      const told = tellings.filter((row) => !before.some(({ id }) => id === row.id))
      // A suggestion is answered in the words it is listed with, so only one that says just that stands for it.
      const open = [...before, ...told].find(
        (row) =>
          isOpenProposal(row) &&
          (from.suggestion ? saysJustThis(row, says) : row.assigneeBotId === work.assigneeBotId)
      )
      if (open) {
        this.cite(goal.id, open.id, ids, now)
        this.keepLinks(open.id, links, now)
        if (from.suggestion) {
          this.mirror(open.id, from.suggestion.id)
        }
        return { ok: true, proposal: this.get(open.id)!, created: false }
      }
      const answered = this.answeredAlready(told, now)
      if (answered) {
        return refuse(answered)
      }
      if (this.passedOn(goal.id, story, sighting, work, now)) {
        return refuse(GOAL_PROPOSAL_REFUSALS.declined)
      }
      const about = {
        ...work,
        target: scopeKey,
        pages: pagesOf(urls),
        seenAt: sighting.seenAt,
        own: before
      }
      const openItems = from.openItems ?? NO_ITEMS
      const taken = this.active.on({ ...about, waiting: true }, openItems)
      if (taken) {
        const seen = { ids, links, assigneeBotId: work.assigneeBotId }
        const standing = this.joined(goal, taken, seen, now, from.suggestion === undefined)
        return standing
          ? { ok: true, proposal: standing, created: false }
          : { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.taken, taken }
      }
      const beside = from.tellsBeside ? this.active.beside(about, openItems) : []
      if (beside.length > 0) {
        return { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.besideDraft, beside }
      }
      if (from.sessionId && !this.takeRunSlot(from.sessionId)) {
        return refuse(GOAL_PROPOSAL_REFUSALS.full)
      }
      const key = goalProposalKey(story, scopeKey, work.workKind, work.assigneeBotId)
      this.freeKey(goal.id, key)
      const id = `p_${randomUUID()}`
      this.db
        .prepare(
          `INSERT INTO goal_proposals (id, goal_id, cluster_id, proposal_key, title, why, ask,
             action_kind, work_kind, auto_action, blast_radius, scope_key, suggestion_id,
             assignee_bot_id, urgency, rank, state, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          work.workKind,
          input.autoAction ?? null,
          JSON.stringify(radius.blastRadius),
          scopeKey,
          from.suggestion?.id ?? null,
          work.assigneeBotId,
          input.urgency,
          goalProposalRank(evidence),
          input.urgency === 'urgent' ? 'candidate' : 'queued',
          input.urgency === 'urgent' ? now + GOAL_TIMES.urgentFreshness : null,
          now
        )
      this.cite(goal.id, id, ids, now)
      this.keepLinks(id, links, now)
      before.forEach((row) => this.supersede(row.id, id, now))
      return { ok: true, proposal: this.get(id)!, created: true }
    })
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
