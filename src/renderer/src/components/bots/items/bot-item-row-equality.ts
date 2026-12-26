// When a Bot item row may skip a render: a fresh host read decodes every item anew, so the row compares
// the parts it shows by value.
import type {
  BotItem,
  BotItemLinkView,
  BotItemPullRequest
} from '../../../../../shared/bots/bot-items'
import { structuralValuesEqual } from '../../../../../shared/collections/structural-value-equality'

type ItemFieldEqual = (a: BotItem, b: BotItem) => boolean
const skipped: ItemFieldEqual = () => true

/** A PR as the row reads it: its peek's pill, and a worker's worktree for the diff chip. */
function prParts(pr: BotItemPullRequest | null): string | null {
  return pr?.shown ? `${pr.number}:${pr.state}:${pr.worktreeId ?? ''}` : pr ? 'server' : null
}

/** A link as the row reads it: which one it is, and the parts its hover peek shows. */
function sameLink(left: BotItemLinkView, right: BotItemLinkView | undefined): boolean {
  if (!right || left.kind !== right.kind || left.ref !== right.ref) {
    return false
  }
  if (left.kind === 'dispatch' && right.kind === 'dispatch') {
    return (
      left.latest === right.latest &&
      left.state === right.state &&
      left.report?.subject === right.report?.subject &&
      prParts(left.pr) === prParts(right.pr)
    )
  }
  if (left.kind === 'pr' && right.kind === 'pr') {
    return prParts(left.pr) === prParts(right.pr)
  }
  if (left.kind === 'url' && right.kind === 'url') {
    return left.issue?.state === right.issue?.state
  }
  if (left.kind === 'automation' && right.kind === 'automation') {
    return structuralValuesEqual(left, right)
  }
  return true
}

/** How each field compares when the version is unchanged. Only the item's own write bumps the version,
 *  so its long texts (which the row never shows) skip; its links by what its peek shows; its question
 *  by its event; joined parts (names, chat) compare by value. Typed per field, so a new field needs a rule. */
const ITEM_FIELD_RULES: Record<keyof BotItem, ItemFieldEqual> = {
  uid: (a, b) => a.uid === b.uid,
  number: (a, b) => a.number === b.number,
  owner: (a, b) => structuralValuesEqual(a.owner, b.owner),
  assignee: (a, b) => structuralValuesEqual(a.assignee, b.assignee),
  title: (a, b) => a.title === b.title,
  description: skipped,
  doneMeans: skipped,
  status: (a, b) => a.status === b.status,
  review: (a, b) => a.review?.revision === b.review?.revision,
  chat: (a, b) => structuralValuesEqual(a.chat, b.chat),
  madeBy: (a, b) => structuralValuesEqual(a.madeBy, b.madeBy),
  // Decide whether it has a row of its own.
  parentItemId: (a, b) => a.parentItemId === b.parentItemId,
  parentRunId: (a, b) => a.parentRunId === b.parentRunId,
  origin: (a, b) => structuralValuesEqual(a.origin, b.origin),
  people: (a, b) => structuralValuesEqual(a.people, b.people),
  question: (a, b) => structuralValuesEqual(a.question, b.question),
  // Read by the item's own view; the row never shows it.
  waitingAsk: skipped,
  // Shown only in the item's header menu, which reads the live item.
  autoClose: skipped,
  selfClosing: skipped,
  // Read by the bot's reminder alone.
  dismissed: skipped,
  // Shown only at the foot of the item's own Activity, which reads the live item.
  handling: skipped,
  // The delivery ledger: shown in the item's header, which reads the live item.
  deliveries: skipped,
  closeNote: (a, b) => a.closeNote === b.closeNote,
  wait: (a, b) => a.wait?.text === b.wait?.text && a.wait?.at === b.wait?.at,
  links: (a, b) =>
    a.links.length === b.links.length &&
    a.links.every((left, index) => sameLink(left, b.links[index])),
  version: (a, b) => a.version === b.version,
  lastEventId: (a, b) => a.lastEventId === b.lastEventId,
  othersLastEventId: (a, b) => a.othersLastEventId === b.othersLastEventId,
  snoozedUntil: (a, b) => a.snoozedUntil === b.snoozedUntil,
  lastActivityAt: (a, b) => a.lastActivityAt === b.lastActivityAt,
  createdAt: (a, b) => a.createdAt === b.createdAt,
  updatedAt: (a, b) => a.updatedAt === b.updatedAt,
  closedAt: (a, b) => a.closedAt === b.closedAt
}
const ITEM_FIELD_EQUALS = Object.values(ITEM_FIELD_RULES)

/** Equal for the row: a fresh host read decodes every item anew. Constant work per item. */
export function sameBotItemForRow(a: BotItem, b: BotItem): boolean {
  if (a === b) {
    return true
  }
  if (a.version !== b.version || a.updatedAt !== b.updatedAt) {
    return false
  }
  return ITEM_FIELD_EQUALS.every((equal) => equal(a, b))
}
