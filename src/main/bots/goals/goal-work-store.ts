// What goals gather and propose, and what their owner answers.
import type SyncDatabase from '../../sqlite/sync-database'
import { runBoundedIncrementalVacuum } from '../../sqlite/incremental-auto-vacuum'
import type { GoalAudience, GoalProposalResponse } from '../../../shared/bots/bot-goals'
import { GoalCatalogStore } from './goal-catalog-store'
import { GoalFeedback, type GoalFeedbackActor } from './goal-feedback'
import { decayGoalFindings } from './goal-finding-decay'
import type { GoalFindingInput, GoalFindingQuery } from './goal-findings'
import { GoalProposals, type GoalProposalInput, type GoalProposalOutcome } from './goal-proposals'
import type { GoalResponseOutcome } from './goal-store-types'
import { GOAL_PROPOSAL_REFUSALS } from './goal-store-types'

export class GoalWorkStore extends GoalCatalogStore {
  protected readonly proposals: GoalProposals
  protected readonly feedback: GoalFeedback

  protected constructor(db: SyncDatabase) {
    super(db)
    this.proposals = new GoalProposals(db, this.inTransaction, this.findings)
    this.feedback = new GoalFeedback(db)
  }

  // Findings

  recordFindings(botId: string, inputs: readonly GoalFindingInput[], now = Date.now()): number {
    return this.findings.recordBatch(botId, inputs, now)
  }

  recordBotFinding(botId: string, input: GoalFindingInput, now = Date.now()) {
    return this.findings.record(botId, input, now, 'bot')
  }

  clusterFindings(
    botId: string,
    findingIds: readonly string[],
    into: { clusterId: string } | { title?: string },
    now = Date.now()
  ) {
    return this.findings.cluster(botId, findingIds, into, now)
  }

  listFindings(botId: string, query?: GoalFindingQuery) {
    return this.findings.list(botId, query)
  }

  pendingFindings(botId: string, audience?: GoalAudience) {
    return this.findings.pending(botId, audience)
  }

  goalIdsOfFindings(findingIds: readonly string[]) {
    return this.findings.goalIdsOf(findingIds)
  }

  markTriaged(findingIds: readonly string[], now = Date.now()): void {
    this.findings.markTriaged(findingIds, now)
  }

  decay(now = Date.now()) {
    const decayed = this.transaction(() => decayGoalFindings(this.db, now))
    runBoundedIncrementalVacuum(this.db)
    return decayed
  }

  // Proposals

  draftProposal(
    botId: string,
    input: GoalProposalInput,
    from: { sessionId?: string; look?: boolean } = {},
    now = Date.now()
  ): GoalProposalOutcome {
    const goal = this.goal(input.goalId)
    return this.proposals.draft(goal?.botId === botId ? goal : null, input, now, from)
  }

  proposal(id: string) {
    return this.proposals.get(id)
  }

  proposalEvidence(id: string) {
    return this.findings.list(this.proposals.get(id)?.botId ?? '', {
      ids: this.proposals.evidence(id),
      raw: true
    })
  }

  listProposals(botId: string, query?: Parameters<GoalProposals['list']>[1]) {
    return this.proposals.list(botId, query)
  }

  readyForDigest(botId: string) {
    return this.proposals.readyForDigest(botId)
  }

  proposalToDigest(id: string): void {
    this.proposals.toDigest(id)
  }

  reserveProposal(id: string, digestId: string, alerts?: boolean) {
    return this.proposals.reserve(id, digestId, alerts)
  }

  unfinishedPresentations(botId: string) {
    return this.proposals.unfinished(botId)
  }

  proposalPresented(id: string, now = Date.now()): void {
    this.proposals.presented(id, now)
  }

  resolveProposal(id: string, to: Parameters<GoalProposals['resolve']>[1], now = Date.now()) {
    return this.proposals.resolve(id, to, now)
  }

  completeProposal(id: string): void {
    this.proposals.complete(id)
  }

  expireProposals(now = Date.now()) {
    return this.proposals.expire(now)
  }

  /** What an urgent proposal's review reads of its goal's past. */
  urgentHistory(goalId: string, dayStart: number, now = Date.now()) {
    return {
      presentedToday: this.proposals.urgentPresentedSince(goalId, dayStart),
      quieted: this.feedback.urgentQuieted(goalId, now)
    }
  }

  /** The owner's one-tap answer: the proposal, what it taught, and any raised autonomy together. */
  respond(
    botId: string,
    id: string,
    response: GoalProposalResponse,
    actor: GoalFeedbackActor,
    raiseAutonomy: boolean,
    now = Date.now()
  ): GoalResponseOutcome {
    return this.transaction((): GoalResponseOutcome => {
      const proposal = this.proposals.get(id)
      if (proposal?.botId !== botId) {
        return { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.gone }
      }
      const takes = response === 'accept' || response === 'auto_draft_next'
      if (
        proposal.state !== 'presented' ||
        !this.proposals.resolve(id, takes ? 'accepted' : 'declined', now)
      ) {
        return { ok: true, handled: true, proposal }
      }
      this.feedback.add(
        {
          botId,
          goalId: proposal.goalId,
          proposalId: id,
          proposalKey: proposal.proposalKey,
          kind: response === 'accept' ? 'accepted' : response,
          title: proposal.title,
          urgent: proposal.urgency === 'urgent',
          actor
        },
        now
      )
      if (response === 'less_like_this' && proposal.clusterId) {
        this.findings.weaken(proposal.clusterId)
      }
      const goal = this.goal(proposal.goalId)
      if (response === 'auto_draft_next' && raiseAutonomy && goal?.autonomy === 'observe') {
        this.updateGoal(botId, goal.id, { autonomy: 'prep' }, now)
      }
      return { ok: true, proposal: this.proposals.get(id)!, goal: this.goal(proposal.goalId) }
    })
  }

  startPrep(id: string, dispatchId: string) {
    return this.proposals.startPrep(id, dispatchId)
  }

  prepIn(id: string, worktreeId: string): void {
    this.proposals.prepIn(id, worktreeId)
  }

  proposalsOfItems(itemUids: readonly string[]) {
    return this.proposals.ofItems(itemUids)
  }

  proposalsWithStaleWorktree() {
    return this.proposals.withStaleWorktree()
  }

  finishPrep(id: string, made: Parameters<GoalProposals['finishPrep']>[1]): void {
    this.proposals.finishPrep(id, made)
  }

  failPrep(id: string, reason: string, mayRetry?: boolean) {
    return this.proposals.failPrep(id, reason, mayRetry)
  }

  clearWorktree(id: string): void {
    this.proposals.clearWorktree(id)
  }
}
