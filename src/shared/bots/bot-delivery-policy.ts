// What a bot's delivery does by default (`bot item deliver`): close its item quietly, or ask its owner to
// accept it first. The owner sets it per bot (Settings, "Ask me to accept deliveries") and may override it on
// one item (bot-item-acceptance.ts reads the override from the owner's own `edited` event alone).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const BOT_DELIVERY_POLICIES = ['close', 'ask'] as const
export const BotDeliveriesSchema = lazyZodSchema(() => z.enum(BOT_DELIVERY_POLICIES))
export type BotDeliveries = (typeof BOT_DELIVERY_POLICIES)[number]

/** Whether the bot closes finished work itself: every bot does until its owner asks to accept deliveries.
 *  False for a bot that is gone, so nothing closes on a policy nobody can read. */
export function botDeliveriesClose(
  bot: { deliveries?: BotDeliveries } | null | undefined
): boolean {
  return bot ? bot.deliveries !== 'ask' : false
}
