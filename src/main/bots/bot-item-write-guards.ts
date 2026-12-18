import {
  isOpenBotItemStatus,
  type BotItemActor,
  type BotItemStatus
} from '../../shared/bots/bot-items'
import { BotItemError } from './bot-item-error'
import type { BotItemLinkInput } from './bot-items-input'
import type { BotItemRecord } from './bot-items-schema'

/** The owner-write rules readable from the item alone: its bot's, and open unless this reopens it. */
export function assertBotItemOwnerWrite(
  item: BotItemRecord,
  actor: BotItemActor,
  reopenTo?: BotItemStatus
): void {
  if (actor.kind === 'bot' && actor.botId !== item.ownerBotId) {
    throw new BotItemError(
      'not_owner',
      `Item ${item.number} belongs to another bot. Read it, or ask its bot.`
    )
  }
  assertBotItemOpen(item, reopenTo)
}

/** Links on an open item: any agent attaches its own work (workers it started, PRs, URLs, files) to
 *  any item here; only the item's own agent links another's workers. `startedBy` names a Dispatch's
 *  starting agent, read only for a link by someone else. */
export function assertBotItemAttach(
  item: BotItemRecord,
  actor: BotItemActor,
  links: readonly BotItemLinkInput[],
  startedBy: (dispatchId: string) => string | null
): void {
  if (actor.kind === 'bot' && actor.botId !== item.ownerBotId) {
    const other = links.find(
      (link) => link.kind === 'dispatch' && startedBy(link.ref) !== actor.botId
    )
    if (other) {
      throw new BotItemError(
        'not_owner',
        `Item ${item.number} belongs to another bot: link only workers you started, not dispatch:${other.ref}.`
      )
    }
    if (!isOpenBotItemStatus(item.status)) {
      throw new BotItemError('item_closed', `Item ${item.number} is closed. Ask its bot.`)
    }
    return
  }
  assertBotItemOpen(item)
}

function assertBotItemOpen(item: BotItemRecord, reopenTo?: BotItemStatus): void {
  if (isOpenBotItemStatus(item.status)) {
    return
  }
  const closed = item.status === 'done' ? 'done' : 'canceled'
  if (reopenTo !== 'planned' && reopenTo !== 'working') {
    throw new BotItemError(
      'item_closed',
      `Item ${item.number} is ${closed}; reopen it with \`--status planned\` or \`--status in-progress\`, or comment on it.`
    )
  }
}
