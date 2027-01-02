// `bot item set --waits-on`: what kind of thing a Waiting item waits on, never guessed from its note.
import type { BotItemStatus } from '../../shared/bots/bot-items'
import {
  BOT_ITEM_WAITS_ON_REFUSED,
  parseBotItemWaitsOn,
  type BotItemWaitsOn
} from '../../shared/bots/bot-item-waits-on'
import { getOptionalStringFlag } from '../arguments/flags'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'

/** --waits-on, which a move to Waiting must carry: a linked wake can end while the item still waits. */
export function waitsOnFlag(
  flags: HandlerContext['flags'],
  to: BotItemStatus | undefined
): BotItemWaitsOn | undefined {
  const value = getOptionalStringFlag(flags, 'waits-on')
  const known = parseBotItemWaitsOn(value?.trim().toLowerCase())
  if (value && !known) {
    throw new RuntimeClientError('invalid_argument', BOT_ITEM_WAITS_ON_REFUSED)
  }
  if (to === 'waiting' && !known) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--status waiting needs --waits-on. ${BOT_ITEM_WAITS_ON_REFUSED}`
    )
  }
  return known ?? undefined
}
