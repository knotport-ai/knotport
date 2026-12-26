// Whether an item's Activity ends on its bot working on the owner's latest comment. The host tracks the
// turn the comment woke (`item.handling`); a comment still on its way shows it at once, where the comment
// will wake the bot, and a refused one never does. An answer the read already shows ends it before the
// host's next read says so.
import { isOpenBotItemStatus, type BotItem, type BotItemEvent } from './bot-items'
import { parseBotItemEventId } from './bot-item-reference'

/** A bot write that answers the owner, as the host counts it: linking a worker is not one. */
const ANSWER_KINDS: ReadonlySet<string> = new Set(['commented', 'status', 'edited', 'reassigned'])

export type BotItemWorkingInput = {
  item: Pick<BotItem, 'status' | 'owner' | 'assignee' | 'handling'>
  events: readonly BotItemEvent[]
  /** A comment the owner sent is on its way to the host, not refused. */
  sending: boolean
  /** The owner's comments wake the item's bot here: the item is not deleted, the bot not paused, and
   *  the item is the bot's own, not a teammate's shared copy that wakes no one. */
  wakes: boolean
}

export function botItemShowsWorking({
  item,
  events,
  sending,
  wakes
}: BotItemWorkingInput): boolean {
  if (!wakes || !isOpenBotItemStatus(item.status) || item.assignee?.kind === 'owner') {
    return false
  }
  if (sending) {
    return true
  }
  const since = item.handling ? parseBotItemEventId(item.handling.eventId) : null
  if (since === null) {
    return false
  }
  return !events.some(
    (event) =>
      event.actor.kind === 'bot' &&
      event.actor.botId === item.owner.botId &&
      ANSWER_KINDS.has(event.kind) &&
      (parseBotItemEventId(event.id) ?? 0) > since
  )
}
