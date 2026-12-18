// The bot side of the inbox: which bots have items in Needs you, those items, and pending access requests.
import { recomputeOn } from '@/lib/recompute-on'
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  readBotNeedsYouOthersLast,
  readBots,
  subscribeToBotChanges
} from '@/lib/bot-catalog-snapshot'
import type { HostAccessRequest } from '@/lib/bot-access-requests'
import { botRefKey } from '@/lib/bot-hosts'
import { readBotItemsSeen, subscribeBotItemsSeen } from '@/lib/bot-items-seen'
import { useBotItems, type BotItemsRead } from '@/components/bots/items/use-bot-items'
import { useAppStore } from '@/store'
import { selectBotsEnabled } from '@/lib/bots-enabled'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotChangeKind } from '../../../../../shared/bots/bot-change-scope'
import { parseBotItemEventId, type BotItem } from '../../../../../shared/bots/bot-items'
import {
  readActivityInboxBots,
  subscribeToBotsAndSeen,
  type ActivityInboxBot
} from './activity-inbox'
import { botItemsInNeedsYou } from './activity-inbox-bot-item-reads'
import { useLiveAccessRequests } from './use-live-access-requests'

// Inbox rows show Needs you items only, never worker badges, so worker notices do not need item re-reads.
const INBOX_ITEMS_KINDS: readonly BotChangeKind[] = ['items']
const MAX_TIMER_MS = 2 ** 31 - 1

// A primitive key, so the external-store snapshot is stable between notifications.
function readBotsNeedingYouKey(): string {
  return readActivityInboxBots(selectBotsEnabled(useAppStore.getState()))
    .map(({ bot, count }) => `${botRefKey(bot)}\u0000${count}`)
    .join('\u0001')
}

export type ActivityInboxBotSources = {
  /** Bots with items in Needs you; their items are read, since read items stay listed until cleared. */
  bots: ActivityInboxBot[]
  requests: readonly HostAccessRequest[]
}

const NO_REQUESTS: readonly HostAccessRequest[] = []

/** From what the renderer already holds (no fetch): the bots to read items for, and access requests. */
export function useActivityInboxBotSources(): ActivityInboxBotSources {
  const botsEnabled = useAppStore(selectBotsEnabled)
  const botsKey = useSyncExternalStore(subscribeToBotsAndSeen, readBotsNeedingYouKey)
  // The bot list's identity too, so a renamed bot reaches the rows.
  const allBots = useSyncExternalStore(subscribeToBotChanges, readBots)
  const bots = useMemo(
    () => recomputeOn([botsKey, allBots], () => readActivityInboxBots(botsEnabled)),
    [botsEnabled, botsKey, allBots]
  )
  const requests = useLiveAccessRequests()
  return { bots, requests: botsEnabled ? requests : NO_REQUESTS }
}

/**
 * A bot's items in Needs you, as its Items tab groups them, and the seen mark they're told against: the bot's as
 * the inbox's visit opened, or null when its host is too old to keep one (every item is a to-do). `items` is null
 * until its list has been read.
 */
export type BotItemsNeedingYou = {
  items: BotItem[] | null
  /** Every item still in Needs you, including snoozed items, for mark pruning; null with `items`. */
  open: BotItem[] | null
  seen: number | null
  /** A read landed since the reader mounted; until then `items` may be a kept list that misses items added since. */
  landed: boolean
  /** Landed, its latest read didn't fail, and no re-read due, running or deferred while hidden: only such a list
   *  may drop marks. */
  current: boolean
  /** The list read `items` and `open` come from: `current` is checked against the store again before it decides. */
  source: BotItemsRead | null
  /** No list at all and the read failed: the inbox offers `retry` where the rows would be. */
  failed: boolean
  retry: () => void
}

/**
 * The bot's seen cursor the rows are told against: the newest this window knows (the list's own and the bot's),
 * held as the inbox's visit opened once a read has landed, so a row read only by its mark never flips mid-visit.
 * Between visits it follows the cursor, so the Dock and bell count against what the bot's host holds now.
 */
function useVisitSeenCursor(
  bot: Pick<Bot, 'id' | 'hostId' | 'itemsSeen'>,
  read: BotItemsRead | null,
  landed: boolean,
  visit: number | null
): number {
  const known = useSyncExternalStore(subscribeBotItemsSeen, () => readBotItemsSeen(bot))
  const live = Math.max(parseBotItemEventId(read?.seenEventId ?? '') ?? 0, known)
  const [held, setHeld] = useState<{ visit: number; seen: number } | null>(null)
  if (visit !== null && landed && held?.visit !== visit) {
    setHeld({ visit, seen: live })
  }
  return visit !== null && held?.visit === visit ? held.seen : live
}

/**
 * Reads one bot's items for the unread projection, through the same shared read as its Items tab (one read per
 * bot, re-read on item notices only), and reports those in Needs you. Mounted by `ActivityUnreadProjectionHost`
 * for as long as the bot is counted, open inbox or not.
 */
export const ActivityInboxBotItemsReader = React.memo(function ActivityInboxBotItemsReader({
  bot,
  onItems,
  visit
}: {
  bot: Bot
  onItems: (key: string, value: BotItemsNeedingYou | undefined) => void
  /** The open inbox's visit (`readActivityInboxVisit`), or null while it is closed. */
  visit: number | null
}): null {
  const { read, state, refreshFailed, landed, pending, retry } = useBotItems(bot, INBOX_ITEMS_KINDS)
  const key = botRefKey(bot)
  // A host too old to say what is new to you lists every item as a to-do.
  const todo = useSyncExternalStore(
    subscribeToBotChanges,
    () => readBotNeedsYouOthersLast(bot) === null
  )
  const cursor = useVisitSeenCursor(bot, read, landed, visit)
  const seen = todo ? null : cursor
  const failed = read === null && state === 'failed'
  const [deadlineTick, setDeadlineTick] = useState(0)
  const cachedItemsRef = useRef<{
    read: typeof read
    deadlineTick: number
    deadline: number | null
    items: BotItem[] | null
    open: BotItem[] | null
  } | null>(null)
  useEffect(() => {
    const cached = cachedItemsRef.current
    const now = Date.now()
    let items: BotItem[] | null
    let open: BotItem[] | null
    let deadline: number | null
    if (
      cached &&
      cached.read === read &&
      cached.deadlineTick === deadlineTick &&
      (cached.deadline === null || cached.deadline > now)
    ) {
      items = cached.items
      open = cached.open
      deadline = cached.deadline
    } else {
      const listed = read ? botItemsInNeedsYou(read.items, now) : null
      items = listed?.items ?? null
      open = listed?.open ?? null
      deadline = listed?.deadline ?? null
      cachedItemsRef.current = { read, deadlineTick, deadline, items, open }
    }
    // A failed re-read keeps the last good list, which may miss items another device marked since.
    const current = landed && !pending && !refreshFailed
    onItems(key, { items, open, seen, landed, current, source: read, failed, retry })
    if (deadline === null) {
      return
    }
    const timer = setTimeout(
      () => setDeadlineTick((tick) => tick + 1),
      Math.min(Math.max(1, deadline - now), MAX_TIMER_MS)
    )
    return () => clearTimeout(timer)
  }, [key, read, deadlineTick, seen, landed, pending, refreshFailed, failed, retry, onItems])
  useEffect(() => () => onItems(key, undefined), [key, onItems])
  return null
})
