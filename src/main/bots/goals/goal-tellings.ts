// The proposals that told one story: the same group of findings, or the same title, for the same kind of
// action. They are one proposal only where they are about exactly the same thing, so each telling keeps what
// it is about, and nothing is written to one before that is compared.
import { createHash } from 'node:crypto'
import { suggestionTitleKey } from '../../../shared/bots/bot-look-around'
import { GOAL_TIMES, type GoalActionKind, type GoalWorkKind } from '../../../shared/bots/bot-goals'
import {
  isOpenProposal,
  proposalOf,
  SELECT_PROPOSALS,
  type StoredGoalProposal
} from './goal-proposal-row'
import { GoalProposalTargets } from './goal-proposal-targets'
import {
  CI_FAILURE_WINDOW_MS,
  sameEpisode,
  workKinship,
  type Sighting,
  type Work
} from './goal-same-work'
import { isCiTarget } from './goal-target'
import { GOAL_PROPOSAL_REFUSALS } from './goal-store-types'

/** What is told: one group of findings, or a title, for one kind of action. */
export function goalStoryKey(
  goalId: string,
  about: { clusterId: string | null; title: string },
  actionKind: GoalActionKind
): string {
  return createHash('sha256')
    .update(`${goalId}\n${about.clusterId ?? suggestionTitleKey(about.title)}\n${actionKind}`)
    .digest('hex')
}

/** One telling of a story: what exactly it is about, what kind of work it asks for and of which bot. Two
 *  with one title may be two pieces of work, so each has a key of its own, which opens with its story's. */
export function goalProposalKey(
  story: string,
  scopeKey: string | null,
  workKind: GoalWorkKind | null,
  assigneeBotId: string | null
): string {
  const told = [scopeKey, workKind, assigneeBotId]
  return told.every((part) => part === null)
    ? story
    : `${story}:${createHash('sha256').update(JSON.stringify(told)).digest('hex').slice(0, 16)}`
}

const STORY_CHARS = 64

export class GoalTellings extends GoalProposalTargets {
  /** Every telling of a story that is about exactly this, newest first. One title on another pull request
   *  tells another piece of work, as does one that asks for another kind of it or hands it to another bot,
   *  and a failure seen again days apart is another failure. */
  protected tellings(
    goalId: string,
    story: string,
    sighting: Sighting,
    work: Work
  ): StoredGoalProposal[] {
    const { scopeKey } = sighting
    return this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE p.goal_id = ? AND substr(p.proposal_key, 1, ${STORY_CHARS}) = ?
           ORDER BY p.created_at DESC, p.id`
      )
      .all(goalId, story)
      .flatMap(proposalOf)
      .filter(
        (row) =>
          row.scopeKey === scopeKey &&
          sameEpisode(row, sighting) &&
          // One story: its title or its findings say it is the same already.
          workKinship(row, work, scopeKey) !== 'apart'
      )
  }

  /** What its owner did with one of these lately, or another bot's that says the same was taken up. */
  protected answeredAlready(told: readonly StoredGoalProposal[], now: number): string | null {
    const recent = told.filter(
      (row) => !isOpenProposal(row) && now - (row.resolvedAt ?? row.createdAt) < GOAL_TIMES.notNow
    )
    if (recent.some(({ state }) => state === 'declined')) {
      return GOAL_PROPOSAL_REFUSALS.declined
    }
    return recent.some(
      ({ state, mergedInto }) =>
        state === 'accepted' ||
        state === 'done' ||
        // Another bot's proposal of the same thing was taken up in its place.
        (state === 'withdrawn' && mergedInto !== null)
    )
      ? GOAL_PROPOSAL_REFUSALS.handled
      : null
  }

  /** Lets a new telling have its key. An answered one from long ago makes room for it; one that still waits
   *  or was started stays, under a key of its own. */
  protected freeKey(goalId: string, key: string): void {
    this.db
      .prepare(
        `DELETE FROM goal_proposals WHERE goal_id = ? AND proposal_key = ?
           AND state IN ('declined','expired','withdrawn','done') AND retire_owed = 0`
      )
      .run(goalId, key)
    this.db
      .prepare(
        `UPDATE goal_proposals SET proposal_key = proposal_key || ':' || id
          WHERE goal_id = ? AND proposal_key = ?`
      )
      .run(goalId, key)
  }

  /** Said about the same telling before, even where its proposal is gone or was another surface's. */
  protected passedOn(
    goalId: string,
    story: string,
    sighting: Sighting,
    work: Work,
    now: number
  ): boolean {
    const { scopeKey, seenAt } = sighting
    const key = goalProposalKey(story, scopeKey, work.workKind, null)
    return this.db
      .prepare(
        `SELECT f.proposal_id, f.proposal_key, f.at FROM goal_feedback f
          WHERE f.goal_id = ? AND substr(f.proposal_key, 1, ${STORY_CHARS}) = ? AND f.at > ?
            AND f.kind IN ('not_now','less_like_this')`
      )
      .all(goalId, story, now - GOAL_TIMES.notNow)
      .some((row) => {
        // A suggestion dismissed before it could be a proposal is known only by its title.
        if (row.proposal_id === null) {
          return true
        }
        const said = this.get(String(row.proposal_id))
        if (said) {
          return (
            said.scopeKey === scopeKey &&
            sameEpisode(said, sighting) &&
            workKinship(said, work, scopeKey) !== 'apart'
          )
        }
        const lately =
          !isCiTarget(scopeKey) || Math.abs(Number(row.at) - seenAt) <= CI_FAILURE_WINDOW_MS
        return lately && String(row.proposal_key) === key
      })
  }
}
