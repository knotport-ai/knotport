import type { BotItem } from '../../../src/shared/bots/bot-items'
import { suggestionTitleKey, type BotUpNext } from '../../../src/shared/bots/bot-look-around'

/** Suggestions without the ones an item already asks about: a goal's proposal is that item, under
 *  Needs you, and is answered there once. */
export function upNextWithoutAsked(
  upNext: BotUpNext | undefined,
  items: readonly Pick<BotItem, 'status' | 'title'>[] | undefined
): BotUpNext | undefined {
  if (!upNext || !items) {
    return upNext
  }
  const asked = new Set(
    items
      .filter(({ status }) => status === 'needs_you')
      .map(({ title }) => suggestionTitleKey(title))
  )
  const left = upNext.items.filter(({ title }) => !asked.has(suggestionTitleKey(title)))
  return left.length === upNext.items.length ? upNext : { ...upNext, items: left }
}
