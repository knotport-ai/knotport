// Rows the owner just closed, left out of a list until the host's read shows their new state.
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { BOT_ITEM_GROUP_IDS, type BotItemGroups } from '../../../../../shared/bots/bot-item-groups'
import type { ExitingCardTest } from '@/lib/card-exit-motion/card-exit-removals'

/** One item's identity in every list showing it: Home rows and Tasks cards drop it together. */
export function botItemExitKey(item: Pick<BotItem, 'uid' | 'owner'>): string {
  return `bot-item:${item.owner.botId}:${item.uid}`
}

/** What a close changes: its status, or the question a Dismiss ends. */
export function botItemExitSignature(item: Pick<BotItem, 'status' | 'question'>): string {
  return `${item.status}|${item.question?.eventId ?? ''}`
}

export function withoutExitingItems(
  groups: BotItemGroups,
  exiting: ExitingCardTest
): BotItemGroups {
  let changed = false
  const next = { ...groups }
  for (const id of BOT_ITEM_GROUP_IDS) {
    const rows = groups[id]
    const kept = rows.filter((item) => !exiting(botItemExitKey(item), botItemExitSignature(item)))
    if (kept.length !== rows.length) {
      next[id] = kept
      changed = true
    }
  }
  return changed ? next : groups
}
