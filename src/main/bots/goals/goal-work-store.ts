// What goals gather and propose, and what their owner answers.
import type SyncDatabase from '../../sqlite/sync-database'
import { runBoundedIncrementalVacuum } from '../../sqlite/incremental-auto-vacuum'
import type {
  GoalAudience,
  GoalFeedbackKind,
  GoalProposalResponse
} from '../../../shared/bots/bot-goals'
import { GoalFeedback, type GoalFeedbackActor } from './goal-feedback'
import { decayGoalFindings } from './goal-finding-decay'
import type { GoalFindingInput, GoalFindingQuery } from './goal-findings'
import type {
  GoalProposalInput,
  GoalProposalOutcome,
  GoalProposals,
  GoalProposalSource
} from './goal-proposals'
import { isOpenProposal, type StoredGoalProposal } from './goal-proposal-row'
import type { BotItemOwnerActor } from '../bot-items-input'
import { isAsListed } from './goal-carried-suggestion'
import { GOAL_CLOSE_NOTES } from './goal-close-notes'
import type { OpenItems } from './goal-open-item'
import type { GoalAnswering, GoalResponseOutcome } from './goal-store-types'
import { GOAL_PROPOSAL_REFUSALS } from './goal-store-types'
import { GoalTargetStore } from './goal-target-store'

/** Where nobody said what is open, every yes given before may still be under way. */
export const ITEMS_UNREAD: OpenItems = { mark: 0, items: [] }

const takesUp = (response: GoalProposalResponse): boolean =>
  response === 'accept' || response === 'auto_draft_next'

export class GoalWorkStore extends GoalTargetStore {
  protected readonly feedback: GoalFeedback

  protected constructor(db: SyncDatabase) {
    super(db)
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
    from: GoalProposalSource = {},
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

  releaseProposal(id: string): void {
    this.proposals.release(id)
  }

  unfinishedPresentations(botId: string) {
    return this.proposals.unfinished(botId)
  }

  proposalPresented(id: string, now = Date.now()): boolean {
    return this.proposals.presented(id, now)
  }

  /** Ends one outside its card, and only that one: the same thing from other bots is not shown there.
   *  What an item says ends it only while that item carries it. */
  resolveProposal(
    id: string,
    to: Parameters<GoalProposals['resolve']>[1],
    now = Date.now(),
    itemUid?: string
  ): boolean {
    return this.transaction(
      () => this.isCarriedBy(this.proposals.get(id), itemUid) && this.proposals.resolve(id, to, now)
    )
  }

  /** False once a briefing took the proposal from the item something was read on. What its owner said
   *  there is then read again as that item is let go, and never starts another. */
  private isCarriedBy(proposal: StoredGoalProposal | null, itemUid: string | undefined): boolean {
    return itemUid === undefined || proposal?.itemUid === itemUid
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

  /** The owner's one-tap answer: the proposal, what it taught, any raised autonomy, and the item a yes
   *  to a briefed one will start, together. Of the others it `covers`, a yes ends each and teaches it
   *  nothing, "not now" is said of each, and "less like this" is about the one it was said of. None is
   *  answered while an item that asked before may hold an answer, nor from a briefing that has it no
   *  more. */
  respond(
    botId: string,
    id: string,
    response: GoalProposalResponse,
    actor: GoalFeedbackActor,
    raiseAutonomy: boolean,
    now = Date.now(),
    {
      covers = [],
      by = { kind: 'owner' },
      rollupId,
      itemUid,
      openItems = ITEMS_UNREAD,
      itemVersions = {},
      listed,
      started = false,
      confirmBeside
    }: GoalAnswering = {}
  ): GoalResponseOutcome {
    return this.transaction((): GoalResponseOutcome => {
      const proposal = this.proposals.get(id)
      if (proposal?.botId !== botId) {
        return { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.gone }
      }
      const presented = proposal.state === 'presented'
      const waits = presented || (listed !== undefined && isOpenProposal(proposal))
      if (!waits || !this.isCarriedBy(proposal, itemUid)) {
        return { ok: true, handled: true, proposal }
      }
      if (listed && !isAsListed(proposal, listed)) {
        return { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.unlike, unlike: true }
      }
      if (!presented && (proposal.digestId !== null || proposal.prepState === 'running')) {
        return { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.preparing }
      }
      if (proposal.goalStatus === 'archived') {
        return { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.archived }
      }
      if (rollupId !== undefined && proposal.rollupId !== rollupId) {
        return { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.elsewhere }
      }
      if (itemUid === undefined && this.proposals.isMoving(proposal, covers)) {
        return { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.moving }
      }
      // The same thing was started from another bot since its owner was shown both, so this yes would
      // start it twice. It still waits, and what they read next says so.
      if (takesUp(response) && covers.some((other) => this.isTakenUp(other))) {
        return { ok: true, handled: true, proposal }
      }
      const taken =
        takesUp(response) && !started ? this.underWay(proposal, covers, openItems) : null
      if (taken) {
        const shown = [proposal, ...this.shownTwins(proposal, covers)]
        // An item its owner acted on, as by this yes, stays theirs: it still asks, and nothing starts.
        if (itemUid !== undefined || shown.some((entry) => this.isTouched(entry, itemVersions))) {
          return { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.covered, taken }
        }
        const ended = this.endAsTaken(proposal, covers, taken, {
          note: GOAL_CLOSE_NOTES.covered,
          versions: itemVersions,
          now
        })
        return { ok: true, handled: true, proposal: this.proposals.get(id)!, ended }
      }
      const beside =
        takesUp(response) && !started
          ? this.askBeside(
              id,
              openItems,
              [proposal, ...this.shownTwins(proposal, covers)],
              confirmBeside
            )
          : null
      if (beside) {
        return { ok: false, refusal: GOAL_PROPOSAL_REFUSALS.beside, beside }
      }
      const answered = this.answer(proposal, response, covers, actor, now, by)
      const goal = this.goal(proposal.goalId)
      if (response === 'auto_draft_next' && raiseAutonomy && goal?.autonomy === 'observe') {
        this.updateGoal(botId, goal.id, { autonomy: 'prep' }, now)
      }
      return {
        ok: true,
        ...answered,
        goal: this.goal(proposal.goalId)
      }
    })
  }

  /** Carries an answer out on a proposal that waits for one, inside the caller's write. */
  protected answer(
    proposal: StoredGoalProposal,
    response: GoalProposalResponse,
    covers: readonly string[],
    actor: GoalFeedbackActor,
    now: number,
    by: BotItemOwnerActor
  ): { proposal: StoredGoalProposal; also: StoredGoalProposal[] } {
    const takes = takesUp(response)
    const twins = response === 'less_like_this' ? [] : this.shownTwins(proposal, covers)
    this.proposals.resolve(proposal.id, takes ? 'accepted' : 'declined', now)
    this.learn(proposal, response === 'accept' ? 'accepted' : response, actor, now)
    if (takes) {
      this.proposals.oweItem(proposal.id, { response, by })
      twins.forEach((twin) => this.proposals.coveredBy(twin.id, proposal.id, now))
    } else if (response === 'not_now') {
      for (const twin of twins) {
        this.proposals.resolve(twin.id, 'declined', now)
        this.learn(twin, 'not_now', actor, now)
      }
    } else if (proposal.clusterId) {
      this.findings.weaken(proposal.clusterId)
    }
    return { proposal: this.proposals.get(proposal.id)!, also: twins }
  }

  private isTakenUp(id: string): boolean {
    const state = this.proposals.get(id)?.state
    return state === 'accepted' || state === 'done'
  }

  /** What the answer taught, kept with the bot and goal that proposed it, whoever showed it. */
  protected learn(
    proposal: StoredGoalProposal,
    kind: Exclude<GoalFeedbackKind, 'dismissed_suggestion'>,
    actor: GoalFeedbackActor,
    now: number
  ): void {
    this.feedback.add(
      {
        botId: proposal.botId,
        goalId: proposal.goalId,
        proposalId: proposal.id,
        proposalKey: proposal.proposalKey,
        kind,
        title: proposal.title,
        urgent: proposal.urgency === 'urgent',
        actor
      },
      now
    )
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

  askedOn(itemUid: string) {
    return this.proposals.askedOn(itemUid)
  }

  itemsOfProposals(itemUids: readonly string[]) {
    return this.proposals.itemsOfProposals(itemUids)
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
