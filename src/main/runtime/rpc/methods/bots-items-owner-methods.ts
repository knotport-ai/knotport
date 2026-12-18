// `bots.items.owner.*`: the owner's panel, on the desktop or a paired phone; an agent's CLI is refused.
// Every comment and status change mails the item's chat, one mail per action and chat; a snooze mails none.
import {
  BOT_ITEM_LIMITS,
  BOT_ITEM_STATUSES,
  botItemEventId,
  parseBotItemEventId
} from '../../../../shared/bots/bot-items'
import {
  BotItemsOwnerList,
  BotItemsOwnerMark,
  BotItemsOwnerOpened,
  BotItemsOwnerRename,
  BotItemsOwnerRouteRequest,
  BotItemsOwnerSnooze,
  BotItemsOwnerStatus
} from '../../../../shared/rpc-contract/bots-items-params'
import { chooseBotRequestTask } from './orchestration/messaging/bot-request-task'
import { BOT_ITEMS_OWNER_AUTO_CLOSE } from './bots-items-owner-auto-close'
import { BotItemError } from '../../../bots/bot-item-error'
import {
  mergeBotItemActivityMarks,
  sameBotItemActivityMarks
} from '../../../../shared/bots/bot-item-activity-marks'
import { defineMethod } from '../core'
import {
  currentBotItemMarkFacts,
  prunedBotItemActivityMarks,
  readBotItemMarkFacts,
  withBotItemMarkWrites
} from './bots-items-owner-mark-prune'
import { BOT_ITEM_OWNER_COMMENT_METHOD } from './bots-items-owner-comment'
import { SHARED_TASK_APPROVAL_METHODS } from './shared-task-approvals'
import { SHARE_BY_BOT } from '../../../../shared/bots/bot-share-rpc-methods'
import {
  assertItemsOfBot,
  itemsSeenOf,
  itemMarksOf,
  withItemMarks,
  markItemsSeen,
  ownerActor
} from './bots-items-owner-person'
import { botItemListScope, botItemsOfPeople } from '../../../bots/bot-item-access'
import { parseCursor, resolveItem } from './bots-items-write-support'
import { itemsAccess } from './bots-items-caller'
import { allOpenItems, BOT_ITEMS_OWNER_SHOW, ownerViews } from './bots-items-owner-reads'
import { peopleItemsAccess } from './bots-items-people'
import { botItemCountsForClient, botItemsForClient } from './bots-items-waiting-compat'

const LIST = defineMethod({
  name: 'bots.items.owner.list',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotItemsOwnerList,
  handler: async (params, context) => {
    ownerActor(context)
    const { botItems } = context.runtime
    const people =
      params.peopleScope && peopleItemsAccess(context, params.peopleScope, params.botId)
    const store = people?.store ?? botItems.store()
    const read = async (records: Parameters<typeof ownerViews>[2]) => {
      const items = await ownerViews(context, params.botId, records, params.summary, people?.store)
      people?.assertCurrent()
      return botItemsForClient(items, context)
    }
    // An older client names one chat; a group's panel names its rooms' member sessions.
    const chatIds = params.chatIds ?? (params.chatId !== undefined ? [params.chatId] : undefined)
    // A picked person's items, else the caller's default (a teammate's own) or everyone's when asked:
    // the same scope the items commands list.
    const scope =
      params.person === undefined
        ? botItemListScope(itemsAccess(context), params.everyone === true)
        : botItemListScope(botItemsOfPeople(params.person === null ? null : [params.person]))
    const chat = { ...(chatIds ? { chatIds } : {}), ...scope }
    // Read after the rows, so a mark another device moved meanwhile is the one sent.
    const seenEventId = (): string =>
      people
        ? botItemEventId(0)
        : botItemEventId(
            itemsSeenOf(
              context,
              context.runtime.bots.list().find((bot) => bot.id === params.botId)
            )
          )
    if (params.uids) {
      // What a notice named: those items (an absent one is deleted or out of scope), with the counts.
      const named = await store.list({
        botId: params.botId,
        ...chat,
        statuses: BOT_ITEM_STATUSES,
        uids: params.uids,
        limit: params.uids.length
      })
      return {
        items: await read(named.items),
        counts: botItemCountsForClient(named.counts, context),
        seenEventId: seenEventId()
      }
    }
    // Every open item, then closed ones a page at a time; a Closed page asked alone skips the open.
    const closedCursor = parseCursor(params.closedCursor)
    const open =
      closedCursor && params.closedOnly ? [] : await allOpenItems(store, params.botId, chat)
    const pageSize = params.closedLimit ?? BOT_ITEM_LIMITS.listPage
    const closed = await store.list({
      botId: params.botId,
      ...chat,
      statuses: ['done', 'canceled'],
      limit: pageSize + 1,
      ...(closedCursor ? { cursor: closedCursor } : {})
    })
    const closedRows = closed.items.slice(0, pageSize)
    const lastClosed = closedRows.at(-1)
    // An item closed between the two reads is in both: once, as Closed.
    const closedUids = new Set(closedRows.map((item) => item.uid))
    const stillOpen = open.filter((item) => !closedUids.has(item.uid))
    return {
      items: await read([...stillOpen, ...closedRows]),
      counts: botItemCountsForClient(closed.counts, context),
      seenEventId: seenEventId(),
      ...(closed.items.length > pageSize && lastClosed
        ? { nextClosedCursor: `${lastClosed.lastActivityAt}:${lastClosed.number}` }
        : {})
    }
  }
})

const ROUTE_REQUEST = defineMethod({
  name: 'bots.items.owner.routeRequest',
  permission: 'workspace',
  share: 'not-shared',
  params: BotItemsOwnerRouteRequest,
  handler: async ({ messageId, botId, uid }, context) => {
    ownerActor(context)
    return chooseBotRequestTask(context.runtime, messageId, { botId, uid })
  }
})

const RENAME = defineMethod({
  name: 'bots.items.owner.rename',
  permission: 'workspace',
  share: 'not-shared',
  params: BotItemsOwnerRename,
  handler: async ({ botId, item, title, expectedVersion }, context) => {
    const actor = ownerActor(context)
    const { botItems } = context.runtime
    const store = botItems.store()
    const record = await resolveItem(store, item)
    assertItemsOfBot(botId, [record])
    const result = await store.ownerRename(record.uid, title, expectedVersion, actor)
    if (result.eventId !== null) {
      botItems.changed([record])
    }
    return { title: title.trim() }
  }
})

/** The owner lets the bot close an item itself once its work clears, or takes that back: the one grant
 *  that lets a bot mark a deliverable item done without the owner's Accept; a bot cannot write it. */
const STATUS = defineMethod({
  name: 'bots.items.owner.status',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotItemsOwnerStatus,
  handler: async (params, context) => {
    const actor = ownerActor(context)
    const { botItems } = context.runtime
    const people =
      params.peopleScope && peopleItemsAccess(context, params.peopleScope, params.botId)
    const store = people?.store ?? botItems.store()
    const items = await Promise.all(params.items.map((ref) => resolveItem(store, ref)))
    assertItemsOfBot(params.botId, items)
    const uids = items.map((item) => item.uid)
    people?.assertCurrent()
    const result = await store.ownerStatus(
      {
        uids,
        to: params.status,
        ...(params.reason !== undefined ? { reason: params.reason } : {}),
        ...(params.note !== undefined ? { note: params.note } : {}),
        ...(params.comment !== undefined ? { comment: params.comment } : {})
      },
      actor
    )
    if (people) {
      people.changed(items)
      people.assertCurrent()
    } else {
      botItems.changed(items)
      await botItems.sendOwedMail()
    }
    return {
      items: result.items.map((entry) => ({
        uid: entry.uid,
        eventId: entry.eventId === null ? null : botItemEventId(entry.eventId),
        woke: entry.woke
      }))
    }
  }
})

const SNOOZE = defineMethod({
  name: 'bots.items.owner.snooze',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotItemsOwnerSnooze,
  handler: async (params, context) => {
    const actor = ownerActor(context)
    const { botItems } = context.runtime
    const people =
      params.peopleScope && peopleItemsAccess(context, params.peopleScope, params.botId)
    const store = people?.store ?? botItems.store()
    const items = await Promise.all(params.items.map((entry) => resolveItem(store, entry.item)))
    assertItemsOfBot(params.botId, items)
    people?.assertCurrent()
    const result = await store.ownerSnooze(
      {
        items: items.map((item, index) => ({
          uid: item.uid,
          othersLastEventId: parseBotItemEventId(params.items[index]!.othersLastEventId) ?? 0
        })),
        until: params.until
      },
      actor
    )
    if (people) {
      people.changed(items)
      people.assertCurrent()
    } else {
      botItems.changed(items)
    }
    return {
      items: result.items.map((entry) => ({
        uid: entry.uid,
        eventId: entry.eventId === null ? null : botItemEventId(entry.eventId)
      }))
    }
  }
})

const OPENED = defineMethod({
  name: 'bots.items.owner.opened',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotItemsOwnerOpened,
  handler: async (params, context) => {
    ownerActor(context)
    const { runtime } = context
    if (params.peopleScope) {
      peopleItemsAccess(context, params.peopleScope, params.botId)
      return { seenEventId: botItemEventId(0) }
    }
    const requested =
      params.seenEventId !== undefined ? parseBotItemEventId(params.seenEventId) : null
    if (params.seenEventId !== undefined && requested === null) {
      throw new BotItemError('invalid_argument', 'seenEventId takes an event id such as e41.')
    }
    const latest = await runtime.botItems.store().latestEventId(params.botId)
    const target = requested !== null ? Math.min(requested, latest) : latest
    return { seenEventId: await markItemsSeen(context, params.botId, target) }
  }
})

// Activity's read / clear / unread per item, kept on the bot so the desktop, a paired desktop and the phone
// agree; each person's own, as their seen mark is (`bots.items.owner.opened`).
const MARK = defineMethod({
  name: 'bots.items.owner.mark',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotItemsOwnerMark,
  handler: async (params, context) => {
    ownerActor(context)
    if (params.peopleScope) {
      peopleItemsAccess(context, params.peopleScope, params.botId)
      return { marks: {} }
    }
    // An item this call writes is the caller's to decide: never pruned in the same call.
    const prune = (params.prune ?? []).filter((uid) => !Object.hasOwn(params.marks, uid))
    return withBotItemMarkWrites(params.botId, async () => {
      // Mark writes of this bot run one at a time here, so its saved marks are current: only items with a mark
      // are read, and a call whose asks name none has nothing to verify.
      const saved = context.runtime.bots.list().find((bot) => bot.id === params.botId)
      const savedMarks = saved ? itemMarksOf(context, saved) : {}
      const marked = prune.filter((uid) => Object.hasOwn(savedMarks, uid))
      const host = context.runtime.botItems
      const read = marked.length > 0 ? await readBotItemMarkFacts(host, params.botId, marked) : null
      let verified = marked.length === 0
      const bot = await context.runtime.bots.update(params.botId, (current) => {
        // Checked at the write: an item written while this waited (unsnoozed, back in Needs you) may no longer be
        // as read. Snoozes are told by the clock now.
        const facts = currentBotItemMarkFacts(read, host)
        verified ||= facts !== null
        // Pruned before the merge, so past the cap a mark that no longer decides anything makes room, not an
        // older one that still does. The call's own writes are never pruned, so nothing else changes.
        const stored = itemMarksOf(context, current)
        const pruned = facts
          ? prunedBotItemActivityMarks(stored, marked, facts, Date.now())
          : stored
        const marks = mergeBotItemActivityMarks(pruned, params.marks, itemsSeenOf(context, current))
        // Nothing changed: no bot write, and no bot notice making every client re-read the list.
        return sameBotItemActivityMarks(stored, marks)
          ? null
          : withItemMarks(context, current, marks)
      })
      // The edits landed either way; an unverified prune is left for the device to ask again.
      return {
        marks: itemMarksOf(context, bot),
        ...(verified ? {} : { pruneUnverified: true })
      }
    })
  }
})

export const BOT_ITEMS_OWNER_METHODS = [
  LIST,
  BOT_ITEMS_OWNER_SHOW,
  RENAME,
  ROUTE_REQUEST,
  BOT_ITEM_OWNER_COMMENT_METHOD,
  ...SHARED_TASK_APPROVAL_METHODS,
  STATUS,
  BOT_ITEMS_OWNER_AUTO_CLOSE,
  SNOOZE,
  OPENED,
  MARK
]
