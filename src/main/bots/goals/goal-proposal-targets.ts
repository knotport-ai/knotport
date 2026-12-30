// What proposals are about: the addresses and findings each rests on, the suggestion it mirrors, and what
// else is about the same.
import type { Goal } from '../../../shared/bots/bot-goals'
import { GoalActiveWork, type ActiveWork } from './goal-active-work'
import { keptLink } from './goal-link'
import { GoalProposalLifecycle, OPEN_PROPOSALS } from './goal-proposal-lifecycle'
import {
  LINKS_READ,
  proposalOf,
  SELECT_PROPOSALS,
  type StoredGoalProposal
} from './goal-proposal-row'
import { kinshipOf, twoFailures, type Sighting, type Work } from './goal-same-work'
import { probeOf } from './goal-store-rows'
import { isCiTarget } from './goal-target'

/** An address something was seen under, by which bot, and when that was, for one with a time of its own: a
 *  failing run. */
export type SeenLink = { url: string; at: number | null; botId: string }

/** Why Knotport ends a proposal by itself: what it closes its item with, and what does the work instead. */
export type GoalEnding = { note: string; by?: Pick<ActiveWork, 'proposalId' | 'itemUid'> }

/** How the items that carry proposals stood when they were looked at: by item, its version while nobody but
 *  its bot had touched it, else null. One that is not there has no entry. */
export type ItemVersions = Readonly<Record<string, number | null>>

/** Whether no card, item or briefing has brought it to its owner yet, nor is about to. */
export const isUnseen = ({
  state,
  digestId,
  prepState,
  rollupId,
  itemUid
}: Pick<
  StoredGoalProposal,
  'state' | 'digestId' | 'prepState' | 'rollupId' | 'itemUid'
>): boolean =>
  (state === 'candidate' || state === 'queued') &&
  digestId === null &&
  prepState === null &&
  rollupId === null &&
  itemUid === null

/** Whether a yes to it is a yes to exactly this: these words, this thing, this work, this bot. */
export const saysJustThis = (
  row: StoredGoalProposal,
  says: Work & Pick<StoredGoalProposal, 'why' | 'ask' | 'scopeKey'>
): boolean =>
  row.title === says.title &&
  row.why === says.why &&
  row.ask === says.ask &&
  row.scopeKey === says.scopeKey &&
  row.actionKind === says.actionKind &&
  row.workKind === says.workKind &&
  row.assigneeBotId === says.assigneeBotId

export class GoalProposalTargets extends GoalProposalLifecycle {
  readonly active = new GoalActiveWork(this.db)

  /** Open proposals the host knows exactly what are about, oldest first. One whose draft is being made
   *  waits until that run is over. */
  openWithTarget(): StoredGoalProposal[] {
    return this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE p.scope_key IS NOT NULL AND p.state IN ${OPEN_PROPOSALS}
           AND g.status <> 'archived' AND COALESCE(p.prep_state, '') <> 'running'
         ORDER BY p.created_at, p.id`
      )
      .all()
      .flatMap(proposalOf)
  }

  /** Ends one by itself. The item that asks for it is owed its close, which only an item nobody touched
   *  since `versions` was read gets: any other carries its proposal on. */
  endFor(
    { id, itemUid }: Pick<StoredGoalProposal, 'id' | 'itemUid'>,
    { note, by }: GoalEnding,
    versions: ItemVersions,
    now: number
  ): void {
    if (this.resolve(id, 'withdrawn', now)) {
      this.db
        .prepare(
          `UPDATE goal_proposals SET merged_into = ?, covered_item_uid = ?, end_note = ?,
             retire_owed = CASE WHEN item_uid IS NULL THEN retire_owed ELSE 1 END,
             retired_item_version = CASE WHEN item_uid IS NULL THEN retired_item_version ELSE ? END,
             retired_item_uid = COALESCE(item_uid, retired_item_uid), item_uid = NULL
            WHERE id = ?`
        )
        .run(
          by?.proposalId ?? null,
          by?.itemUid ?? null,
          note,
          itemUid === null ? null : (versions[itemUid] ?? null),
          id
        )
    }
  }

  /** Other addresses the same thing was seen under. The newest ones are kept with the first. One named
   *  again is no later sighting than it was; the same run run again is. A failure is only ever as late as a
   *  run said it was: one that says no time says nothing of when it failed. */
  keepLinks(id: string, links: readonly SeenLink[], now: number): void {
    const proposal = this.get(id)
    if (!proposal) {
      return
    }
    const untimed = isCiTarget(proposal.scopeKey)
      ? Math.max(proposal.links.length > 0 ? proposal.seenAt : 0, ...links.map(({ at }) => at ?? 0))
      : now
    const keep = this.db.prepare(
      `INSERT INTO goal_proposal_links (proposal_id, url, at, bot_id) VALUES (?1, ?2, ?3, ?5)
         ON CONFLICT (proposal_id, url) DO UPDATE SET at = MAX(at, ?4),
           bot_id = CASE WHEN ?5 IS NULL THEN NULL ELSE bot_id END`
    )
    for (const { url, at, botId } of links) {
      const kept = keptLink(url)
      if (kept !== null) {
        keep.run(id, kept, at ?? untimed, at ?? 0, botId === proposal.botId ? null : botId)
      }
    }
    this.db
      .prepare(
        `DELETE FROM goal_proposal_links WHERE proposal_id = ?1 AND rowid NOT IN
           (SELECT rowid FROM goal_proposal_links WHERE proposal_id = ?1 ORDER BY at DESC, rowid DESC
             LIMIT ${LINKS_READ})`
      )
      .run(id)
  }

  /** Gives what stands for a proposal the addresses that proposal had, each as old as it was and from the bot
   *  that saw it. */
  shareLinks(from: string, to: string, now: number): void {
    const links = this.db
      .prepare(
        `SELECT l.url, l.at, COALESCE(l.bot_id, g.bot_id) AS bot_id FROM goal_proposal_links l
           JOIN goal_proposals p ON p.id = l.proposal_id JOIN goals g ON g.id = p.goal_id
          WHERE l.proposal_id = ? ORDER BY l.rowid`
      )
      .all(from)
      .map((row) => ({ url: String(row.url), at: Number(row.at), botId: String(row.bot_id) }))
    this.keepLinks(to, links, now)
  }

  /** A draft about what something already covers adds only what was seen: another run of the same failure
   *  is one more piece of evidence. Returns the bot's own open proposal, where that may stand for it: one
   *  of its own to bring, for the same bot to start on. */
  protected joined(
    goal: Goal,
    taken: ActiveWork,
    seen: { ids: readonly string[]; links: readonly SeenLink[]; assigneeBotId: string | null },
    now: number,
    mayStand: boolean
  ): StoredGoalProposal | null {
    const standing = taken.proposalId === null ? null : this.get(taken.proposalId)
    if (standing) {
      this.keepLinks(standing.id, seen.links, now)
    }
    if (
      !standing ||
      !mayStand ||
      taken.underWay ||
      standing.botId !== goal.botId ||
      standing.assigneeBotId !== seen.assigneeBotId
    ) {
      return null
    }
    if (standing.goalId === goal.id) {
      this.cite(goal.id, standing.id, seen.ids, now)
    }
    return this.get(standing.id)
  }

  /** What this goal has that nobody was shown yet, and that this suggestion now says in its place: what
   *  mirrored it before, and what is the same work in other words or for another bot to start on. One that is
   *  known to be of another failure stays, though it was listed at the same address. */
  protected unseenBefore(
    goal: Goal,
    { id, replaces }: { id: string; replaces?: string },
    piece: Work & Sighting,
    tellings: readonly StoredGoalProposal[]
  ): StoredGoalProposal[] {
    return this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE p.goal_id = ? AND p.state IN ('candidate','queued')
         ORDER BY p.created_at DESC, p.id`
      )
      .all(goal.id)
      .flatMap(proposalOf)
      .filter(
        (row) =>
          isUnseen(row) &&
          !twoFailures(row, piece) &&
          (row.suggestionId === id ||
            (replaces !== undefined && row.suggestionId === replaces) ||
            tellings.some((telling) => telling.id === row.id) ||
            kinshipOf(row, piece) === 'same')
      )
  }

  /** Puts one nobody was shown out of the way of another that says it now, with what it rested on. */
  protected supersede(from: string, to: string, now: number): void {
    this.shareLinks(from, to, now)
    this.db
      .prepare(
        `INSERT INTO goal_proposal_evidence (proposal_id, finding_id)
         SELECT ?, finding_id FROM goal_proposal_evidence WHERE proposal_id = ? ON CONFLICT DO NOTHING`
      )
      .run(to, from)
    this.db.prepare('UPDATE goal_proposals SET merged_into = ? WHERE merged_into = ?').run(to, from)
    this.db.prepare('DELETE FROM goal_proposals WHERE id = ?').run(from)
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

  protected mirror(id: string, suggestionId: string | null): void {
    this.db
      .prepare('UPDATE goal_proposals SET suggestion_id = ? WHERE id = ?')
      .run(suggestionId, id)
  }

  protected watchedBy(goalId: string) {
    return this.db
      .prepare('SELECT * FROM goal_probes WHERE goal_id = ?')
      .all(goalId)
      .flatMap(probeOf)
  }

  /** Being cited reinforces a finding, so evidence outlives unrelated ones. */
  protected cite(goalId: string, id: string, findingIds: readonly string[], now: number): void {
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
}
