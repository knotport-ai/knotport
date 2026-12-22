// Strictly conversation-scoped Bot item reader for People 1:1 DMs and unified Group chats.
// Reads ONLY items whose chat/session ID belongs to this exact conversation (never a Bot's
// global Home Chat, dev, or other unrelated chats) and never pulls bot-global `useBotNow` asks.
import type { BotItemOlderDelivery } from '../../../../shared/bots/bot-item-schema'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import type { Bot } from '../../../../shared/bot-types'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'
import {
  botItemsByDispatch,
  botItemsClosedInTimeOrder,
  botItemsNeedingOwner,
  botItemStaleDays,
  filterBotItems,
  groupBotItems,
  groupBotsItems,
  type BotItemFilter,
  type BotItemGroups
} from '../../../../shared/bots/bot-item-groups'
import { botItemCursorPlace, botItemReaches } from '../../../../shared/bots/bot-item-merge'
import { isOpenBotItemStatus, type BotItem } from '../../../../shared/bots/bot-items'
import type { BotItemsClosedPage } from '../bots/items/use-bot-items-shown-list'
import { useBotChatItems, type BotItemsRead } from '../bots/items/use-bot-items'
import type { BotItemWalkList } from '../bots/items/use-bot-item-walk'
import { filterConversationScopedBotItems } from './conversation-item-scoping'

const NONE: readonly BotItem[] = []
type ScopedBot = Bot & Pick<BotRef, 'itemsPeopleScope'>

const isClosed = (item: BotItem): boolean => item.status === 'done' || item.status === 'canceled'

type ScopedMemberRead = {
  bot: ScopedBot
  read: BotItemsRead | null
  failed: boolean
  retry: () => void
  seenEventId: string
  scopedItems: readonly BotItem[]
  /** Items the list leaves to another row, which a link in the chat can still open. */
  spokenItems: readonly BotItem[]
  shown: readonly BotItem[]
  staleDays: number | null
  closedTotal: number
  loadMoreClosed: (() => Promise<BotItemsClosedPage>) | null
  closedEnded: boolean
  closedEndAt: number | null
  needsYou: number
  offline: boolean
}

const ScopedBotMemberReader = memo(function ScopedBotMemberReader({
  bot,
  scopedChatIds,
  scopedDelegationIds,
  spokenFor,
  needsYouOnly,
  now,
  report
}: {
  bot: ScopedBot
  scopedChatIds: readonly string[]
  scopedDelegationIds: ReadonlySet<string>
  spokenFor: (item: BotItem) => boolean
  needsYouOnly: boolean
  now: number
  report: (botId: string, read: ScopedMemberRead | null) => void
}): null {
  const t = useTranslate()
  const chatRead = useBotChatItems(bot, scopedChatIds, 'default')
  const offline = useBotHostOffline(bot.hostId)
  const read = chatRead.read
  const rawItems = read?.items ?? NONE
  const peopleConversationId = bot.itemsPeopleScope?.conversationId
  const itemScope = useMemo(
    () => ({ scopedChatIds: new Set(scopedChatIds), scopedDelegationIds, peopleConversationId }),
    [peopleConversationId, scopedChatIds, scopedDelegationIds]
  )
  const inScope = useMemo(
    () => filterConversationScopedBotItems(rawItems, itemScope),
    [itemScope, rawItems]
  )
  const scopedItems = useMemo(
    () => inScope.filter((item) => !spokenFor(item)),
    [inScope, spokenFor]
  )
  const spokenItems = useMemo(() => inScope.filter(spokenFor), [inScope, spokenFor])
  const droppedOutOfScope = rawItems.length !== inScope.length
  const staleDays = botItemStaleDays(bot.itemsStale)
  const seenEventId = read?.seenEventId ?? ''
  const shown = useMemo(
    () =>
      filterBotItems(scopedItems, {
        chatIds: null,
        botIds: null,
        needsYou: needsYouOnly
      }),
    [needsYouOnly, scopedItems]
  )
  const groups = useMemo(
    () => groupBotItems(shown, staleDays, now, seenEventId),
    [now, seenEventId, shown, staleDays]
  )
  const needsYou = useMemo(
    () => botItemsNeedingOwner(scopedItems, staleDays, now),
    [now, scopedItems, staleDays]
  )
  const cursor = read?.nextClosedCursor ?? null
  const chatMore = chatRead.readMore
  const loadMore = useCallback(async (): Promise<BotItemsClosedPage> => {
    const before = new Set(inScope.map((item) => item.uid))
    const end = botItemCursorPlace(cursor)
    const after = await chatMore()
    if (!after) {
      throw new Error(t('bots.items.readMoreClosedFailed', 'Reading more Closed items failed'))
    }
    const scopedAfter = filterConversationScopedBotItems(after.items, itemScope)
    return {
      items: scopedAfter.filter(
        (item) =>
          isClosed(item) &&
          !spokenFor(item) &&
          !before.has(item.uid) &&
          (!end || !botItemReaches(item, end))
      ),
      more: Boolean(after.nextClosedCursor)
    }
  }, [chatMore, cursor, inScope, itemScope, spokenFor, t])

  const closedTotal =
    needsYouOnly || !read || droppedOutOfScope
      ? groups.closed.length
      : (read.counts.done ?? 0) + (read.counts.canceled ?? 0) - spokenItems.filter(isClosed).length
  const loadMoreClosed = needsYouOnly || !cursor || droppedOutOfScope ? null : loadMore
  const closedEnded = needsYouOnly || droppedOutOfScope || (read !== null && !cursor)
  const closedEndAt =
    needsYouOnly || droppedOutOfScope ? null : (botItemCursorPlace(cursor)?.at ?? null)

  const { failed, retry } = chatRead
  useEffect(() => {
    report(bot.id, {
      bot,
      read,
      failed,
      retry,
      seenEventId,
      scopedItems,
      spokenItems,
      shown,
      staleDays,
      closedTotal,
      loadMoreClosed,
      closedEnded,
      closedEndAt,
      needsYou,
      offline
    })
  }, [
    bot,
    closedEndAt,
    closedEnded,
    closedTotal,
    failed,
    loadMoreClosed,
    needsYou,
    offline,
    read,
    report,
    retry,
    scopedItems,
    spokenItems,
    seenEventId,
    shown,
    staleDays
  ])
  useEffect(() => () => report(bot.id, null), [bot.id, report])
  return null
})

function memberClosed(read: ScopedMemberRead): {
  closed: BotItem[]
  more: boolean
  endAt: number | null
} {
  return {
    closed: read.shown.filter(isClosed),
    more: !read.closedEnded,
    endAt: read.closedEndAt
  }
}

export type ConversationScopedBotItemsResult = {
  readers: React.ReactNode
  list: BotItemWalkList & { groups: BotItemGroups }
  ready: boolean
  failedRetry: (() => void) | null
  shown: readonly BotItem[]
  olderDeliveries: readonly BotItemOlderDelivery[]
  hasAnyScopedItems: boolean
  itemOf: (dispatchId: string) => BotItem | null
  botOf: (item: BotItem) => ScopedBot
  botOfUid: (uid: string) => ScopedBot | null
  seenOf: (item: BotItem) => string
  needsYou: number
  openCounts: ReadonlyMap<string, number>
  offline: boolean
}

export function useConversationScopedBotItems({
  bots,
  scopedChatIds,
  scopedDelegationIds,
  spokenFor,
  filter,
  now
}: {
  bots: readonly ScopedBot[]
  scopedChatIds: readonly string[]
  scopedDelegationIds: ReadonlySet<string>
  /** Items another row of the panel already stands for. */
  spokenFor: (item: BotItem) => boolean
  filter: BotItemFilter
  now: number
}): ConversationScopedBotItemsResult {
  const [byBot, setByBot] = useState<ReadonlyMap<string, ScopedMemberRead>>(new Map())
  const report = useCallback((botId: string, read: ScopedMemberRead | null) => {
    setByBot((current) => {
      const next = new Map(current)
      if (read) {
        next.set(botId, read)
      } else {
        next.delete(botId)
      }
      return next
    })
  }, [])

  const activeScope = scopedChatIds.length > 0 && bots.length > 0
  const readers = activeScope
    ? bots.map((bot) => (
        <ScopedBotMemberReader
          key={botRefKey(bot)}
          bot={bot}
          scopedChatIds={scopedChatIds}
          scopedDelegationIds={scopedDelegationIds}
          spokenFor={spokenFor}
          needsYouOnly={filter.needsYou}
          now={now}
          report={report}
        />
      ))
    : null

  const reads = useMemo(
    () =>
      activeScope
        ? bots.flatMap((bot) => {
            const read = byBot.get(bot.id)
            return read && botRefKey(read.bot) === botRefKey(bot) ? [read] : []
          })
        : [],
    [activeScope, bots, byBot]
  )
  const shownReads = useMemo(
    () => reads.filter((read) => filter.botIds === null || filter.botIds.includes(read.bot.id)),
    [filter.botIds, reads]
  )

  const seenByBot = useMemo(
    () => new Map(shownReads.map((read) => [read.bot.id, read.seenEventId])),
    [shownReads]
  )
  const seenOf = useCallback(
    (item: BotItem): string => seenByBot.get(item.owner.botId) ?? '',
    [seenByBot]
  )

  const expectedCount = activeScope
    ? bots.filter((bot) => filter.botIds?.includes(bot.id) ?? true).length
    : 0
  const ready =
    !activeScope ||
    (shownReads.length === expectedCount && shownReads.every((read) => read.read !== null))

  const groups = useMemo(() => {
    const grouped = groupBotsItems(
      shownReads.map((read) => ({
        items: read.shown,
        staleDays: read.staleDays,
        seenEventId: read.seenEventId
      })),
      now
    )
    const settled = new Set(
      botItemsClosedInTimeOrder(shownReads.map(memberClosed)).map((item) => item.uid)
    )
    return { ...grouped, closed: grouped.closed.filter((item) => settled.has(item.uid)) }
  }, [now, shownReads])

  const pagedOwners = useRef(new Map<string, string>())
  const loadMoreClosed = useMemo(() => {
    if (!shownReads.some((read) => read.loadMoreClosed)) {
      return null
    }
    return async (): Promise<BotItemsClosedPage> => {
      const members = await Promise.all(
        shownReads.map(async (read) => {
          const closed = memberClosed(read)
          if (!read.loadMoreClosed) {
            return closed
          }
          const page = await read.loadMoreClosed()
          return { closed: [...closed.closed, ...page.items], more: page.more, endAt: null }
        })
      )
      for (const item of members.flatMap((member) => member.closed)) {
        pagedOwners.current.set(item.uid, item.owner.botId)
      }
      return {
        items: botItemsClosedInTimeOrder(members),
        more: members.some((member) => member.more)
      }
    }
  }, [shownReads])

  const botByUid = useMemo(() => {
    const map = new Map<string, ScopedBot>()
    for (const read of reads) {
      for (const item of [...read.scopedItems, ...read.spokenItems]) {
        map.set(item.uid, read.bot)
      }
    }
    return map
  }, [reads])
  const botById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot])), [bots])
  const itemOf = useMemo(() => {
    const byDispatch = botItemsByDispatch(reads.flatMap((read) => read.scopedItems))
    return (dispatchId: string) => byDispatch.get(dispatchId) ?? null
  }, [reads])
  const failed = shownReads.find((read) => read.failed)
  const openCounts = useMemo(
    () =>
      new Map(
        reads.map((read) => [
          read.bot.id,
          read.scopedItems.filter((item) => isOpenBotItemStatus(item.status)).length
        ])
      ),
    [reads]
  )
  const shown = useMemo(() => shownReads.flatMap((read) => read.shown), [shownReads])
  const olderDeliveries = useMemo(
    () => shownReads.flatMap((read) => read.read?.olderDeliveries ?? []),
    [shownReads]
  )
  const hasAnyScopedItems = useMemo(
    () => reads.some((read) => read.scopedItems.length > 0),
    [reads]
  )

  return {
    readers,
    list: {
      groups,
      closedTotal: shownReads.reduce((sum, read) => sum + read.closedTotal, 0),
      loadMoreClosed,
      closedEnded: shownReads.every((read) => read.closedEnded)
    },
    ready,
    failedRetry: failed?.retry ?? null,
    shown,
    olderDeliveries,
    hasAnyScopedItems,
    itemOf,
    botOf: (item) => botById.get(item.owner.botId)!,
    botOfUid: (uid) => {
      const owner = pagedOwners.current.get(uid)
      return botByUid.get(uid) ?? (owner ? (botById.get(owner) ?? null) : null)
    },
    seenOf,
    needsYou: reads.reduce((sum, read) => sum + read.needsYou, 0),
    openCounts,
    offline: shownReads.some((read) => read.offline)
  }
}
