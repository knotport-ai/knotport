// Whether what a proposal is about is already being done, or already in front of the owner: by any bot,
// in any briefing. Read inside the write that depends on it, so two answers at once start one thing.
import { createHash } from 'node:crypto'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  asStartedFor,
  isOnThis,
  pagesOf,
  workOfTitle,
  type OpenItem,
  type OpenItems,
  type WorkAbout
} from './goal-open-item'
import { OPEN_PROPOSALS, STARTS_AFTER_ANY } from './goal-proposal-lifecycle'
import { proposalOf, SELECT_PROPOSALS, type StoredGoalProposal } from './goal-proposal-row'
import { sameEpisode, twoFailures, workKinship, type Kinship } from './goal-same-work'
import { isOneThing } from './goal-target'

/** For where the open items play no part. */
export const NO_ITEMS: OpenItems = { mark: STARTS_AFTER_ANY, items: [] }

/** Work on the same thing as something: a proposal, the item it is done under, or an item alone. */
export type ActiveWork = {
  botId: string
  title: string
  proposalId: string | null
  itemUid: string | null
  itemNumber: number | null
  /** It is being done, not only proposed. */
  underWay: boolean
}

export type WorkOn = WorkAbout & {
  /** Whether what still waits for the owner's answer counts too. */
  waiting?: boolean
  /** Proposals, with their items, that are this work itself. */
  own?: readonly Pick<StoredGoalProposal, 'id' | 'itemUid' | 'retiredItemUid'>[]
}

/** What a proposal is about. */
export const aboutProposal = ({
  title,
  scopeKey,
  actionKind,
  workKind,
  assigneeBotId,
  links,
  linksWeak,
  seenAt
}: Pick<
  StoredGoalProposal,
  | 'title'
  | 'scopeKey'
  | 'actionKind'
  | 'workKind'
  | 'assigneeBotId'
  | 'links'
  | 'linksWeak'
  | 'seenAt'
>): WorkAbout => ({
  title,
  target: scopeKey,
  actionKind,
  workKind,
  assigneeBotId,
  pages: linksWeak ? [] : pagesOf(links),
  seenAt
})

type Related = { work: ActiveWork; kinship: Exclude<Kinship, 'apart'> }

/** One piece of open work, whatever it is called by now. */
export const activeWorkKey = ({ itemUid, proposalId }: ActiveWork): string =>
  itemUid ?? proposalId ?? ''

/** Open work that may be what a yes would start. `confirm`: what the yes that starts it all the same says
 *  back. */
export type BesideWork = ActiveWork & { confirm: string }

/** Says that its owner was told of this one piece of work beside this proposal, as both read then. It is
 *  good for no other work, and for neither once it says something else. */
export const besideConfirmation = (
  proposal: Pick<
    StoredGoalProposal,
    'id' | 'title' | 'why' | 'ask' | 'scopeKey' | 'actionKind' | 'workKind' | 'assigneeBotId'
  >,
  work: ActiveWork
): string => {
  const { id, title, why, ask, scopeKey, actionKind, workKind, assigneeBotId } = proposal
  const told = [activeWorkKey(work), work.title]
  return createHash('sha256')
    .update(
      JSON.stringify([id, title, why, ask, scopeKey, actionKind, workKind, assigneeBotId, told])
    )
    .digest('hex')
    .slice(0, 32)
}

/** Every open item and proposal on this computer, by what it is about. */
export class GoalActiveWork {
  constructor(private readonly db: SyncDatabase) {}

  /** Whether this item was started for something that nobody proved to be this very work. An item says what
   *  it does only by its title; the proposal it came from knows. */
  isApart(about: WorkAbout, itemUid: string): boolean {
    const from = this.carriedBy([itemUid]).get(itemUid)
    return (
      from !== undefined &&
      (twoFailures(from, { scopeKey: about.target, seenAt: about.seenAt }) ||
        (from.state === 'accepted' && workKinship(from, about, about.target) !== 'same'))
    )
  }

  /** The proposals these items were started for, or ask their owner about, by item. */
  private carriedBy(uids: readonly string[]): ReadonlyMap<string | null, StoredGoalProposal> {
    const rows = this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE p.state IN ('presented','accepted')
           AND p.item_uid IN (SELECT value FROM json_each(?)) ORDER BY p.state = 'accepted'`
      )
      .all(JSON.stringify(uids))
      .flatMap(proposalOf)
    return new Map(rows.map((row) => [row.itemUid, row]))
  }

  /** The work under way that is this very work, or null. */
  on(work: WorkOn, openItems: OpenItems): ActiveWork | null {
    return this.related(work, openItems).find(({ kinship }) => kinship === 'same')?.work ?? null
  }

  /** The work under way on the same thing that may be this work, or may be other work beside it. */
  beside(work: WorkOn, openItems: OpenItems): ActiveWork[] {
    return this.related(work, openItems).flatMap((entry) =>
      entry.kinship === 'unsure' && entry.work.underWay ? entry.work : []
    )
  }

  /** What is on this and not known to be other work: what is being done first, then what waits. Any yes the
   *  items can't have shown counts: one whose item is still to be made, and one given, or finished being
   *  started, after `mark`. */
  private related(
    { waiting = false, own = [], ...about }: WorkOn,
    { mark, items }: OpenItems
  ): Related[] {
    const { target } = about
    if (!isOneThing(target)) {
      return []
    }
    const ids = new Set(own.map(({ id }) => id))
    const uids = new Set(own.flatMap(({ itemUid, retiredItemUid }) => [itemUid, retiredItemUid]))
    const open = new Map(items.map((item) => [item.uid, item]))
    const rows = this.db
      .prepare(
        `${SELECT_PROPOSALS} WHERE p.scope_key = ?
           AND ((p.state = 'accepted' AND (p.start_owed = 1 OR p.start_seq > ?
                 OR p.item_uid IN (SELECT value FROM json_each(?))))
             OR (? AND g.status <> 'archived' AND p.state IN ${OPEN_PROPOSALS}))
         ORDER BY p.state = 'accepted' DESC, p.state = 'presented' DESC, p.created_at, p.id`
      )
      .all(target, mark, JSON.stringify([...open.keys()]), waiting ? 1 : 0)
      .flatMap(proposalOf)
      .filter(
        (row) =>
          !ids.has(row.id) &&
          (row.state !== 'accepted' || row.itemUid !== null) &&
          sameEpisode(row, { scopeKey: target, seenAt: about.seenAt })
      )
      .map((row) => ({
        kinship: workKinship(row, about, target),
        work: workOfProposal(row, open)
      }))
    const carried = this.carriedBy([...open.keys()])
    const onThis = items.filter((item) => {
      const from = carried.get(item.uid)
      return !uids.has(item.uid) && isOnThis(from ? asStartedFor(item, from) : item, about)
    })
    const listed = onThis.map((item) => {
      const from = carried.get(item.uid)
      const done = from?.state === 'accepted' ? from : workOfTitle(item.title)
      return { kinship: workKinship(done, about, target), work: workOfItem(item) }
    })
    const underWay = rows.filter(({ work }) => work.underWay)
    return [
      ...underWay,
      ...listed.filter(
        ({ work }) => !underWay.some(({ work: { itemUid } }) => itemUid === work.itemUid)
      ),
      ...rows.filter(({ work }) => !work.underWay)
    ].flatMap(({ kinship, work }) => (kinship === 'apart' ? [] : { kinship, work }))
  }
}

/** One that was started is called what its item is called now: its owner may have renamed that since. */
const workOfProposal = (
  row: StoredGoalProposal,
  open: ReadonlyMap<string, OpenItem>
): ActiveWork => {
  const underWay = row.state === 'accepted'
  const item = row.itemUid === null ? undefined : open.get(row.itemUid)
  return {
    botId: underWay ? (row.assigneeBotId ?? row.botId) : row.botId,
    title: (underWay && item?.title) || row.title,
    proposalId: row.id,
    itemUid: underWay ? row.itemUid : null,
    itemNumber: item?.number ?? null,
    underWay
  }
}

const workOfItem = ({ uid, number, botId, title }: OpenItem): ActiveWork => ({
  botId,
  title,
  proposalId: null,
  itemUid: uid,
  itemNumber: number,
  underWay: true
})
