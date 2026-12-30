import { botRefKey, callBotRpc, type BotRef } from '@/lib/bot-hosts'
import {
  BOTS_ITEM_CANCEL_NO_REASON_CAPABILITY,
  BOTS_ITEM_DISMISS_RUNTIME_CAPABILITY
} from '../../../../../shared/bot-runtime-capabilities'
import { botItemStatusFields } from '../../../../../shared/bots/bot-item-status-fields'
import type { BotItem, BotItemStatus } from '../../../../../shared/bots/bot-items'
import { sayYes } from '../bot-beside-confirmations'
import { botHostTakes } from '../bot-host-capability'

/** Items by the bot that holds them, for one write per bot: a host takes only its bot's items. `bot`
 *  is their one bot, or each item's own in a group's merged list. */
export function botItemsByBot<I extends Pick<BotItem, 'uid'>>(
  items: readonly I[],
  bot: BotRef | ((item: I) => BotRef)
): [BotRef, I[]][] {
  const groups = new Map<string, [BotRef, I[]]>()
  for (const item of items) {
    const ref = typeof bot === 'function' ? bot(item) : bot
    const key = botRefKey(ref)
    const group = groups.get(key) ?? [ref, []]
    group[1].push(item)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** One status for any number of items: one mail per chat, so one turn for the bot. `note`: Cancel's
 *  reason, or what Waiting waits on. In progress says yes to what an item proposes. */
export function setBotItemsStatus(
  bot: BotRef,
  uids: readonly string[],
  status: BotItemStatus,
  note?: string
): Promise<unknown> {
  return sayYes(uids, (confirm) =>
    callBotRpc(bot, 'bots.items.owner.status', {
      botId: bot.id,
      items: uids,
      ...botItemStatusFields(
        status,
        note,
        botHostTakes(bot, BOTS_ITEM_CANCEL_NO_REASON_CAPABILITY)
      ),
      ...confirm
    })
  )
}

/** The owner lets the bot close one item itself once its work clears, or takes that back: the one
 *  grant that lets a bot mark a deliverable item done without the owner's Accept. */
export function setBotItemAutoClose(
  bot: BotRef,
  uid: string,
  autoClose: boolean
): Promise<unknown> {
  return callBotRpc(bot, 'bots.items.owner.autoClose', { botId: bot.id, item: uid, autoClose })
}

/** Snoozes items until `until`, or brings them back with null; no mail. Each carries the newest
 *  change by the bot that this view showed, so the host refuses a snooze over something new. */
export function snoozeBotItems(
  bot: BotRef,
  items: readonly Pick<BotItem, 'uid' | 'othersLastEventId'>[],
  until: number | null
): Promise<unknown> {
  return callBotRpc(bot, 'bots.items.owner.snooze', {
    botId: bot.id,
    items: items.map(({ uid: item, othersLastEventId }) => ({ item, othersLastEventId })),
    until
  })
}

/** Whether the bot's host has Dismiss; an older one, or one not known to, shows no such action. */
export function botTakesDismiss(bot: BotRef): boolean {
  return botHostTakes(bot, BOTS_ITEM_DISMISS_RUNTIME_CAPABILITY)
}

/** Dismisses what these items ask, in one write that mails nobody: a delivery closes without being
 *  accepted, a question ends unanswered. `questionIds`: by uid, the question each showed, so the host
 *  refuses to dismiss a newer one. */
export function dismissBotItems(
  bot: BotRef,
  uids: readonly string[],
  questionIds: Readonly<Record<string, string>> = {}
): Promise<unknown> {
  return callBotRpc(bot, 'bots.items.owner.dismiss', {
    botId: bot.id,
    items: uids,
    ...(Object.keys(questionIds).length > 0 ? { questionIds } : {})
  })
}

/** Dismisses the questions these rows show, one write per bot. */
export async function dismissShownBotItems(
  items: readonly BotItem[],
  botOf: (item: BotItem) => BotRef
): Promise<void> {
  await Promise.all(
    botItemsByBot(items, botOf).map(([bot, mine]) =>
      dismissBotItems(
        bot,
        mine.map((item) => item.uid),
        Object.fromEntries(
          mine.flatMap((item) => (item.question ? [[item.uid, item.question.eventId]] : []))
        )
      )
    )
  )
}
