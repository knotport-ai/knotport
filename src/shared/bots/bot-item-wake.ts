// Whether anything but Knotport's own check-back will move an open item: a live worker, or an
// automation or wait linked to it that is still active.
import { isLiveBotItemWorker, type BotItem } from './bot-items'

export function botItemMovesOnItsOwn(item: Pick<BotItem, 'links'>): boolean {
  return item.links.some(
    (link) =>
      (link.kind === 'dispatch' && isLiveBotItemWorker(link.state)) ||
      (link.kind === 'automation' && link.active)
  )
}
