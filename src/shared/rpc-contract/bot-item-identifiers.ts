import { requiredString } from './rpc-param-primitives'

export const Item = requiredString('Name the item by its number.')
/** A group's rooms and threads hold one session per member, and keep each one a member left. */
export const BOT_ITEM_LIST_CHATS_MAX = 5_000
