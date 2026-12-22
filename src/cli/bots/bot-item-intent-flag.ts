// `bot item set --intent`: what the bot asks its owner for, never guessed from the words of the question.
import type { BotItemStatus } from '../../shared/bots/bot-items'
import {
  BOT_ITEM_OWNER_ACTION_KINDS,
  parseBotItemOwnerActionKind,
  type BotItemOwnerActionKind
} from '../../shared/bots/bot-item-owner-action'
import { getOptionalStringFlag } from '../arguments/flags'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'

/** --intent, which a move to Needs you must carry. */
export function intentFlag(
  flags: HandlerContext['flags'],
  to: BotItemStatus | undefined
): BotItemOwnerActionKind | undefined {
  const value = getOptionalStringFlag(flags, 'intent')
  const known = value ? parseBotItemOwnerActionKind(value.trim().toLowerCase()) : undefined
  if (value && !known) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--intent takes ${BOT_ITEM_OWNER_ACTION_KINDS.join(' or ')}`
    )
  }
  if (to === 'needs_you' && !known) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--status needs-you needs --intent: decision when your owner must choose or authorize, verify when they must check something. A finished result goes to `knotport bot item deliver` instead.'
    )
  }
  return known ?? undefined
}
