// What is already being done, or already in front of the owner, on what a proposal is about.
import type SyncDatabase from '../../sqlite/sync-database'
import {
  aboutProposal,
  besideConfirmation,
  NO_ITEMS,
  type ActiveWork,
  type BesideWork,
  type WorkOn
} from './goal-active-work'
import { GoalCatalogStore } from './goal-catalog-store'
import type { OpenItems } from './goal-open-item'
import { isOpenProposal, type StoredGoalProposal } from './goal-proposal-row'
import type { GoalEnding, ItemVersions, SeenLink } from './goal-proposal-targets'
import { GoalProposals } from './goal-proposals'

/** Proposals Knotport ended by itself, as they stood, and ones it left alone because their owner had acted
 *  on the item that carries them. */
export type GoalEndings = { ended: StoredGoalProposal[]; kept: StoredGoalProposal[] }

export class GoalTargetStore extends GoalCatalogStore {
  protected readonly proposals: GoalProposals

  protected constructor(db: SyncDatabase) {
    super(db)
    this.proposals = new GoalProposals(db, this.inTransaction, this.findings)
  }

  /** How far this computer's starts are counted. Read before the open items are, it says which starts they
   *  can't show. */
  startMark(): number {
    return this.proposals.startMark()
  }

  /** What already does this, whoever does it: another proposal said yes to, or an open item. Read in the
   *  write that would start it, so of two answers at once only the first starts anything. */
  protected underWay(
    proposal: StoredGoalProposal,
    covers: readonly string[],
    openItems: OpenItems
  ): ActiveWork | null {
    const own = [proposal, ...this.shownTwins(proposal, covers)]
    return this.proposals.active.on({ ...aboutProposal(proposal), own }, openItems)
  }

  /** Open work on the same thing that may be this very work, and that this yes does not say its owner was
   *  told of. One at a time, as they are told. Nothing is kept of it: the same yes said again without that,
   *  or said on another device, is asked the same. */
  askBeside(
    id: string,
    openItems: OpenItems,
    own: WorkOn['own'],
    confirmed: readonly string[] = []
  ): BesideWork | null {
    const proposal = this.proposals.get(id)
    if (!proposal) {
      return null
    }
    return (
      this.proposals.active
        .beside({ ...aboutProposal(proposal), own }, openItems)
        .map((work) => ({ ...work, confirm: besideConfirmation(proposal, work) }))
        .find(({ confirm }) => !confirmed.includes(confirm)) ?? null
    )
  }

  /** Ends one, and the ones shown beside it, for the work that already does it. Nothing is learned: its
   *  owner did want it. */
  protected endAsTaken(
    proposal: StoredGoalProposal,
    covers: readonly string[],
    taken: ActiveWork,
    { note, versions, now }: { note: string; versions: ItemVersions; now: number }
  ): StoredGoalProposal[] {
    const ended = [proposal, ...this.shownTwins(proposal, covers)]
    for (const each of ended) {
      this.proposals.endFor(each, { note, by: taken }, versions, now)
      if (taken.proposalId !== null) {
        this.proposals.shareLinks(each.id, taken.proposalId, now)
      }
    }
    return ended
  }

  /** The same thing is in front of the owner already, so this one is not brought as another. */
  private shownAlready(proposal: StoredGoalProposal): ActiveWork | null {
    const shown =
      proposal.state === 'presented'
        ? null
        : this.proposals.active.on(
            { ...aboutProposal(proposal), waiting: true, own: [proposal] },
            NO_ITEMS
          )
    return shown?.proposalId && this.proposals.get(shown.proposalId)?.state === 'presented'
      ? shown
      : null
  }

  /** Whether the item that carries it was acted on by its owner. */
  protected isTouched({ itemUid }: StoredGoalProposal, versions: ItemVersions): boolean {
    return itemUid !== null && versions[itemUid] === null
  }

  /** Ends the open proposals of any bot that an open item already does, or that say again what waits for
   *  the owner's answer. One whose owner may still be answering it on an item waits, and one whose owner
   *  did anything on its item stays theirs. */
  endTakenProposals(
    openItems: OpenItems,
    versions: ItemVersions,
    note: string,
    now = Date.now()
  ): GoalEndings {
    return this.transaction(() => {
      const endings: GoalEndings = { ended: [], kept: [] }
      for (const proposal of this.proposals.openWithTarget()) {
        const taken = this.proposals.isMoving(proposal)
          ? null
          : (this.underWay(proposal, [], openItems) ?? this.shownAlready(proposal))
        if (taken && this.isTouched(proposal, versions)) {
          endings.kept.push(proposal)
        } else if (taken) {
          endings.ended.push(...this.endAsTaken(proposal, [], taken, { note, versions, now }))
        }
      }
      return endings
    })
  }

  /** Ends open proposals about something that was settled after each was made. */
  endSettledProposals(
    ids: readonly string[],
    ending: GoalEnding,
    { settledAt, versions }: { settledAt: number; versions: ItemVersions },
    now = Date.now()
  ): GoalEndings {
    return this.transaction(() => {
      const endings: GoalEndings = { ended: [], kept: [] }
      for (const proposal of ids.flatMap((id) => this.proposals.get(id) ?? [])) {
        if (
          !isOpenProposal(proposal) ||
          proposal.prepState === 'running' ||
          settledAt <= proposal.createdAt ||
          this.proposals.isMoving(proposal)
        ) {
          continue
        }
        if (this.isTouched(proposal, versions)) {
          endings.kept.push(proposal)
        } else {
          this.proposals.endFor(proposal, ending, versions, now)
          endings.ended.push(proposal)
        }
      }
      return endings
    })
  }

  /** Notes what is said on the item of a proposal that was left alone. False when that was said before. */
  noteConflict(id: string, note: string): boolean {
    return (
      this.db
        .prepare(
          'UPDATE goal_proposals SET conflict_note = ?1 WHERE id = ?2 AND conflict_note IS NOT ?1'
        )
        .run(note, id).changes > 0
    )
  }

  /** Whether an item is other work on the same thing: a review beside the fix this asks for. */
  isApart(id: string, itemUid: string): boolean {
    const proposal = this.proposals.get(id)
    return proposal !== null && this.proposals.active.isApart(aboutProposal(proposal), itemUid)
  }

  /** What is under way, or already proposed, on one thing. */
  activeWork(work: WorkOn, openItems: OpenItems): ActiveWork | null {
    return this.proposals.active.on(work, openItems)
  }

  /** The same thing, being worked on in a way that may be this work or may be another beside it. */
  besideWork(work: WorkOn, openItems: OpenItems): ActiveWork[] {
    return this.proposals.active.beside(work, openItems)
  }

  /** The same thing was seen under other addresses. */
  keepProposalLinks(id: string, links: readonly SeenLink[], now = Date.now()): void {
    this.transaction(() => this.proposals.keepLinks(id, links, now))
  }

  /** Every open proposal, of any bot, that says exactly what it is about. */
  proposalsWithTarget(): StoredGoalProposal[] {
    return this.proposals.openWithTarget()
  }

  /** The others an answer reaches: ones that still say the same, of those its owner was shown. */
  protected shownTwins(
    proposal: StoredGoalProposal,
    covers: readonly string[]
  ): StoredGoalProposal[] {
    return this.proposals.twins(proposal).filter(({ id }) => covers.includes(id))
  }
}
