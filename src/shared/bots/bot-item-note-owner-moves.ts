// The owner's one line for items they moved from the Items tab, in the chat's note: accepting a
// delivery is its own word, so a bot's self-close and the owner's acceptance never read alike.
import type { BotItemNoteEntry } from './bot-item-note'
import { botItemStatusName } from './bot-item-status-name'
import type { BotItemStatus } from './bot-items'

type Translate = (key: string, fallback: string, values?: Record<string, unknown>) => string
type Move = Extract<BotItemNoteEntry, { event: 'status' }>

/** Several items moved the same way; `items` is the placeholder the chips replace. */
export function ownerMovedManyWords(
  to: BotItemStatus,
  moves: readonly Move[],
  items: string,
  t: Translate
): string {
  const count = moves.length
  if (moves.every((entry) => entry.cause === 'dismissed')) {
    return t('bots.items.chat.youDismissedMany', 'You dismissed {{count}} items: {{items}}', {
      items,
      count
    })
  }
  if (to === 'done' && moves.every((entry) => entry.cause === 'accept')) {
    return t('bots.items.chat.youAcceptedMany', 'You accepted {{count}} items: {{items}}', {
      items,
      count
    })
  }
  if (to === 'done') {
    return t('bots.items.chat.youMarkedManyDone', 'You marked {{count}} items done: {{items}}', {
      items,
      count
    })
  }
  if (to === 'canceled') {
    return t('bots.items.chat.youCanceledMany', 'You canceled {{count}} items: {{items}}', {
      items,
      count
    })
  }
  return t('bots.items.chat.youMovedMany', 'You moved {{count}} items to {{status}}: {{items}}', {
    items,
    count,
    status: botItemStatusName(to, t)
  })
}

export function ownerMovedWords(entry: Move, items: string, t: Translate): string {
  if (entry.cause === 'dismissed') {
    return t('bots.items.chat.youDismissed', 'You dismissed {{items}}', { items })
  }
  if (entry.to === 'done' && entry.cause === 'accept') {
    return t('bots.items.chat.youAccepted', 'You accepted {{items}}', { items })
  }
  if (entry.to === 'done') {
    return t('bots.items.chat.youMarked', 'You marked {{items}} done', { items })
  }
  if (entry.to === 'canceled') {
    return t('bots.items.chat.youCanceled', 'You canceled {{items}}', { items })
  }
  return t('bots.items.chat.youMoved', 'You moved {{items}} to {{status}}', {
    items,
    status: botItemStatusName(entry.to, t)
  })
}
