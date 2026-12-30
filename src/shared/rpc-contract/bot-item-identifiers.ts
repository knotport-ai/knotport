import * as z from 'zod'
import { BESIDE_CONFIRM_MAX } from '../bots/bot-beside-confirm'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { requiredString } from './rpc-param-primitives'

export const Item = requiredString('Name the item by its number.')
/** On an owner's yes: the open work beside it that they were told of, by the token each refusal gave. Sent
 *  only to a host that gave one. */
export const ConfirmBeside = lazyZodSchema(() =>
  z.array(z.string().min(1).max(64)).max(BESIDE_CONFIRM_MAX).optional()
)
/** A group's rooms and threads hold one session per member, and keep each one a member left. */
export const BOT_ITEM_LIST_CHATS_MAX = 5_000
