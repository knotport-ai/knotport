import { projectItemAttachmentEvents } from './bots-attachments-owner'
// The owner's panel's list reads: every open item, and rows where a teammate's item names them, as their chats do.
import { visibleItemActivity, visibleItemEvent } from '../../../../shared/bots/bot-item-activity'
import { botItemGateView } from '../../../bots/bot-item-gate-view'
import type { BotItem } from '../../../../shared/bots/bot-items'
import { botChatPerson } from '../../../../shared/bots/bot-chat-people'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import type { BotItemListQuery } from '../../../bots/bot-items-reads'
import type { BotItemsRemote } from '../../../bots/bot-items-ops'
import {
  BOT_ITEM_LIMITS,
  BOT_ITEM_OPEN_STATUSES,
  parseBotItemEventId
} from '../../../../shared/bots/bot-items'
import { defineMethod, type RpcContext } from '../core'
import { assertItemsOfBot, itemsViewerOf, ownerActor } from './bots-items-owner-person'
import { BotItemsOwnerShow } from '../../../../shared/rpc-contract/bots-items-params'
import { SHARE_BY_BOT } from '../../../../shared/bots/bot-share-rpc-methods'
import { BotItemError } from '../../../bots/bot-item-error'
import { eventViewOf } from '../../../bots/bot-items-rows'
import { peopleItemsAccess } from './bots-items-people'
import { resolveItem } from './bots-items-write-support'
import { botItemEventsForClient, botItemsForClient } from './bots-items-waiting-compat'

/** Each row as the panel shows it: a teammates' item names them. */
export async function ownerViews(
  context: RpcContext,
  botId: string,
  records: readonly BotItemRecord[],
  summary: boolean | undefined,
  store?: BotItemsRemote
): Promise<BotItem[]> {
  const views = await context.runtime.botItems.views(
    records,
    summary,
    false,
    itemsViewerOf(context),
    ...(store ? ([store] as const) : [])
  )
  const bot = context.runtime.bots.list().find((entry) => entry.id === botId)
  return views.map((view, index) => {
    const accounts = records[index]?.actsForAccounts
    return accounts?.length && bot
      ? { ...view, people: accounts.map((account) => botChatPerson(bot, account)) }
      : view
  })
}

/** Every open item of the bot (or its chats, or one person's), however many, read a page at a time. */
export async function allOpenItems(
  store: BotItemsRemote,
  botId: string,
  chat: Pick<BotItemListQuery, 'chatIds' | 'actsForAccounts'>
): Promise<BotItemRecord[]> {
  const open: BotItemRecord[] = []
  let cursor: { at: number; number: number } | undefined
  for (;;) {
    const page = await store.list({
      botId,
      ...chat,
      statuses: BOT_ITEM_OPEN_STATUSES,
      limit: BOT_ITEM_LIMITS.listPageMax + 1,
      ...(cursor ? { cursor } : {})
    })
    open.push(...page.items.slice(0, BOT_ITEM_LIMITS.listPageMax))
    const last = page.items[BOT_ITEM_LIMITS.listPageMax - 1]
    if (page.items.length <= BOT_ITEM_LIMITS.listPageMax || !last) {
      return open
    }
    cursor = { at: last.lastActivityAt, number: last.number }
  }
}

/** The scope's deliveries still waiting though their chat has since settled a later one, each with the
 *  question to dismiss; nothing at all when there are none, as an older host sends. */
export async function olderDeliveries(
  store: BotItemsRemote,
  botId: string,
  chat: Pick<BotItemListQuery, 'chatIds' | 'actsForAccounts'>
): Promise<{ olderDeliveries?: { uid: string; questionId: string }[] }> {
  const older = await store.olderDeliveries({ botId, ...chat })
  return older.length > 0 ? { olderDeliveries: older } : {}
}

export const BOT_ITEMS_OWNER_SHOW = defineMethod({
  name: 'bots.items.owner.show',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotItemsOwnerShow,
  handler: async (params, context) => {
    ownerActor(context)
    const { botItems } = context.runtime
    const people =
      params.peopleScope && peopleItemsAccess(context, params.peopleScope, params.botId)
    const store = people?.store ?? botItems.store()
    const record = await resolveItem(store, params.item)
    assertItemsOfBot(params.botId, [record])
    const after = params.after !== undefined ? parseBotItemEventId(params.after) : 0
    const before = params.before !== undefined ? parseBotItemEventId(params.before) : 0
    if (after === null || before === null) {
      throw new BotItemError('invalid_argument', 'after and before take an event id such as e41.')
    }
    const limit = BOT_ITEM_LIMITS.eventsPage
    const [view] = botItemsForClient(
      await botItems.views(
        [record],
        false,
        true,
        itemsViewerOf(context),
        ...(people ? ([people.store] as const) : [])
      ),
      context
    )
    // The item's own view carries what the acceptance gate knows: the owner's grant and the ledger.
    const facts = await store.closeFacts(record.uid)
    const deliveriesClose = botItems.deliveriesClose(record.ownerBotId)
    const item = { ...view!, ...botItemGateView(facts, view!.links, deliveriesClose) }
    if (params.newest) {
      // The newest page; `earlierCursor` pages back from its oldest event.
      const events = (await store.eventsBefore(record.uid, before, limit + 1)).map(eventViewOf)
      people?.assertCurrent()
      const page = events.slice(-limit)
      const first = page[0]
      return {
        item,
        events: await projectItemAttachmentEvents(
          context,
          record,
          botItemEventsForClient(page.filter(visibleItemEvent), context)
        ),
        activity: visibleItemActivity(item, page),
        ...(events.length > limit && first ? { earlierCursor: first.id } : {})
      }
    }
    const events = (await store.events(record.uid, after, limit + 1)).map(eventViewOf)
    people?.assertCurrent()
    const page = events.slice(0, limit)
    const last = page.at(-1)
    return {
      item,
      events: await projectItemAttachmentEvents(
        context,
        record,
        botItemEventsForClient(page.filter(visibleItemEvent), context)
      ),
      activity: visibleItemActivity(item, page),
      ...(events.length > limit && last ? { nextCursor: last.id } : {})
    }
  }
})
