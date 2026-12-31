// The item writes sent to a host's store: counted host-wide (`value`, for workspace cleanup's recheck) and per item,
// so an Activity mark prune's items read is unsettled only by writes that could change the items it read, never by
// another bot's. Every BotItemsOp is classified exhaustively below so a new op fails typecheck until its reach over
// `markFacts` rows is decided.
import type { BotItemsOp } from './bot-items-ops'
import { ProducerRevision } from '../runtime/sidebar-inputs/producer-revision'

/** Which items' `markFacts` rows a call can change, told from its arguments before it is sent:
 *  `none` changes none; `uid` the item its first argument names; `add` only the item it creates, which no mark
 *  names unless the caller chose its uid (either also those its input `supersedes`); `ownerStatus` / `ownerSnooze` / `ownerDismiss` the items their input lists; `all` any. */
type BotItemMarkReach =
  | 'none'
  | 'uid'
  | 'add'
  | 'ownerStatus'
  | 'ownerSnooze'
  | 'ownerDismiss'
  | 'all'

const OP_MARK_REACH: Record<BotItemsOp, BotItemMarkReach> = {
  // Reads
  get: 'none',
  getStatus: 'none',
  byNumber: 'none',
  newestNumber: 'none',
  links: 'none',
  events: 'none',
  eventsBefore: 'none',
  linksTo: 'none',
  itemsLinking: 'none',
  openLinks: 'none',
  activeCleanupHolds: 'none',
  reportFact: 'none',
  madeActsFor: 'none',
  linkedDispatchRefs: 'none',
  workingDispatchItemUids: 'none',
  chatActivityItems: 'none',
  list: 'none',
  needsYou: 'none',
  markFacts: 'none',
  viewRows: 'none',
  showRows: 'none',
  closeFacts: 'none',
  resolveTaskLinks: 'none',
  sharedTaskViews: 'none',
  askProofs: 'none',
  ownerItemStandings: 'none',
  closes: 'none',
  usageLimitWaitUids: 'none',
  checkBackCandidates: 'none',
  prRepos: 'none',
  ownerCommentByRequest: 'none',
  latestEventId: 'none',
  readSharedAnswer: 'none',
  untouchedVersion: 'none',
  untouchedVersions: 'none',
  olderDeliveries: 'none',
  owedMail: 'none',
  owedCommentAttachmentUploads: 'none',
  prWatchByPr: 'none',
  // Writes outside the items table: PR watches, a discussion's ledger, lineage, and the mail flag on events.
  prWatchArm: 'none',
  prWatchMarkTerminal: 'none',
  prWatchSync: 'none',
  prWatchForgetBot: 'none',
  discussionLedgerAdd: 'none',
  discussionLedger: 'none',
  adoptLineage: 'none',
  markMailSent: 'none',
  // Writes to one named item. A reassign changes the item's owner, so a read for either bot names it.
  set: 'uid',
  deliverQuietly: 'uid',
  comment: 'uid',
  close: 'uid',
  link: 'uid',
  reassign: 'uid',
  linkStartedWorker: 'uid',
  recordWorkerReviews: 'none',
  usageLimitWait: 'uid',
  knotportComment: 'uid',
  checkBack: 'uid',
  prWatchNote: 'uid',
  routeRequest: 'all',
  // At a cap it moves the watch's item, which its arguments do not name.
  prWatchUpdate: 'all',
  ownerComment: 'uid',
  answerSharedQuestion: 'uid',
  holdOwnerAnswer: 'uid',
  ownerRename: 'uid',
  ownerAutoClose: 'uid',
  closeUntouched: 'uid',
  closeAsking: 'uid',
  // Either names its item by `uid`; a start's may be there already.
  add: 'add',
  startFor: 'add',
  ownerStatus: 'ownerStatus',
  ownerSnooze: 'ownerSnooze',
  ownerDismiss: 'ownerDismiss',
  // Writes to whichever items link an automation or belong to a deleted bot.
  waitEnded: 'all',
  deleteBot: 'all'
}

/** Fixed, so the guard holds no entry per item or bot: two items sharing a slot only cost a prune a retry. */
const SLOTS = 1024

/** The slot an item's writes count in; exported so tests can pick items that share one, or don't. */
export function botItemWriteSlot(uid: string): number {
  // FNV-1a.
  let hash = 0x811c9dc5
  for (let index = 0; index < uid.length; index += 1) {
    hash = Math.imul(hash ^ uid.charCodeAt(index), 0x01000193)
  }
  return (hash >>> 0) % SLOTS
}

function hasUid(entry: unknown): entry is { uid: string } {
  return (
    typeof entry === 'object' && entry !== null && 'uid' in entry && typeof entry.uid === 'string'
  )
}

/** The items a write closes as replaced (`supersedes`), beside the one it names. */
function supersededUids(input: unknown): readonly string[] | 'all' {
  if (typeof input !== 'object' || input === null || !('supersedes' in input)) {
    return []
  }
  const uids = input.supersedes
  return Array.isArray(uids) && uids.every((uid) => typeof uid === 'string') ? uids : 'all'
}

/** The items a call names, or `all` when it names none it can be held to. */
function reachedUids(reach: BotItemMarkReach, args: readonly unknown[]): readonly string[] | 'all' {
  const [first] = args
  switch (reach) {
    case 'none':
      return []
    case 'uid': {
      const replaced = supersededUids(args[1])
      return typeof first === 'string' && replaced !== 'all' ? [first, ...replaced] : 'all'
    }
    case 'add': {
      const replaced = supersededUids(first)
      // Without a uid the store makes a fresh one, which no device has seen to mark.
      return replaced === 'all' ? 'all' : [...(hasUid(first) ? [first.uid] : []), ...replaced]
    }
    case 'ownerStatus': {
      const uids =
        typeof first === 'object' && first !== null && 'uids' in first ? first.uids : null
      return Array.isArray(uids) && uids.every((uid) => typeof uid === 'string') ? uids : 'all'
    }
    case 'ownerDismiss':
      return Array.isArray(first) && first.every((uid) => typeof uid === 'string') ? first : 'all'
    case 'ownerSnooze': {
      const items =
        typeof first === 'object' && first !== null && 'items' in first ? first.items : null
      return Array.isArray(items) && items.every(hasUid) ? items.map((item) => item.uid) : 'all'
    }
    case 'all':
      return 'all'
  }
}

/** What an items read was sent against: the shared revision, and each named item's slot. */
export type BotItemsRevision = {
  readonly all: number
  readonly slots: readonly (readonly [number, number])[]
}

export class BotItemWriteRevisions extends ProducerRevision {
  private readonly slots = new Float64Array(SLOTS)
  private all = 0

  /** Every call, before it is sent: the worker answers calls in the order they were sent. Host-wide `bump` stays
   *  the caller's, for writes. */
  sent(op: BotItemsOp, args: readonly unknown[] = []): void {
    const uids = reachedUids(OP_MARK_REACH[op], args)
    if (uids === 'all') {
      this.all += 1
      return
    }
    for (const uid of uids) {
      this.slots[botItemWriteSlot(uid)] += 1
    }
  }

  /** The store closed: no read sent before stands, host-wide or per item. */
  closed(): void {
    this.all += 1
    this.bump()
  }

  /** Taken before a read of `uids` is sent. */
  itemsRevision(uids: readonly string[]): BotItemsRevision {
    const slots = [...new Set(uids.map(botItemWriteSlot))]
    return { all: this.all, slots: slots.map((slot) => [slot, this.slots[slot]!] as const) }
  }

  /** True while nothing that could change the read's items was sent since `itemsRevision`. */
  itemsUnchanged(revision: BotItemsRevision): boolean {
    return (
      revision.all === this.all &&
      revision.slots.every(([slot, value]) => this.slots[slot] === value)
    )
  }
}
