// What a bot item came from: the item or shared run it is part of, and the message that asked for it.
// One item stands for a piece of work; what was handed on from it reads as its child, never as a copy.
import { isOpenBotItemStatus, type BotItem } from './bot-items'

/** The place in a People chat or group whose message started the work. */
export type BotItemOrigin = { conversationId: string; runId?: string; messageId?: string }

export type BotItemLineage = {
  /** The item this one is part of. It can be kept in another bot's list. */
  parentItemId?: string
  /** The shared run that made it. A run's own item is kept under the run's id. */
  parentRunId?: string
  origin?: BotItemOrigin
}

type LineageItem = Pick<BotItem, 'uid' | 'status'> & BotItemLineage

/** The item's parent among `byUid`, by its item, else by the run that made it. */
function parentAmong<T extends LineageItem>(item: T, byUid: ReadonlyMap<string, T>): T | null {
  for (const id of [item.parentItemId, item.parentRunId]) {
    const parent = id && id !== item.uid ? byUid.get(id) : undefined
    if (parent) {
      return parent
    }
  }
  return null
}

/**
 * The open items a list leaves to the row of the work they are part of, each with that row's item.
 * An item stays a row of its own when its parent is not listed or is already closed, when it asks its
 * owner something, and when the records point in a circle: work is never left without a row.
 */
export function rolledUpBotItems(items: readonly LineageItem[]): Map<string, string> {
  const byUid = new Map(items.map((item) => [item.uid, item]))
  const rolledUp = new Map<string, string>()
  for (const item of items) {
    if (!isOpenBotItemStatus(item.status) || item.status === 'needs_you') {
      continue
    }
    const seen = new Set([item.uid])
    let top: LineageItem = item
    for (
      let parent = parentAmong(top, byUid);
      parent && isOpenBotItemStatus(parent.status);
      parent = parentAmong(top, byUid)
    ) {
      if (seen.has(parent.uid)) {
        top = item
        break
      }
      seen.add(parent.uid)
      top = parent
      if (top.status === 'needs_you') {
        break
      }
    }
    if (top !== item) {
      rolledUp.set(item.uid, top.uid)
    }
  }
  return rolledUp
}
