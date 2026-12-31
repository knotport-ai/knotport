// Whether anything but Knotport's own check-back will move an open item: a live worker, or an
// automation or wait linked to it that is still active.
import { isLiveBotItemWorker, type BotItem, type BotItemEvent } from './bot-items'
import { botItemCommentActor } from './bot-item-actor-name'

/** The `why` of Knotport's check-back lines, which never count as the item moving. */
export const BOT_ITEM_CHECK_BACK = 'check_back'

/** Whether Activity credits this comment to Knotport checking back; never read from its words. */
export function isBotItemCheckBack(event: BotItemEvent): boolean {
  if (event.kind !== 'commented') {
    return false
  }
  const actor = botItemCommentActor(event)
  return actor.kind === 'knotport' && actor.why === BOT_ITEM_CHECK_BACK
}

export function botItemMovesOnItsOwn(item: Pick<BotItem, 'links'>): boolean {
  return item.links.some(
    (link) =>
      (link.kind === 'dispatch' && isLiveBotItemWorker(link.state)) ||
      (link.kind === 'automation' && link.active)
  )
}
