import { botItemsNoticeParts } from '../../../../../shared/bots/bot-items-notice-parts'
// One item as its view shows it, read by uid (so any item opens, however old): the item, its newest
// Activity page with older pages on demand, and each change after appended, never re-read whole.
// It paints at once from the list's row or the last read of it, then reads what changed since.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { onBotsChanged, onPeopleBotItemsChanged } from '@/lib/bots-changed-window-event'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/bot-items'
import { mergeBotItemEvents } from '../../../../../shared/bots/bot-item-merge'
import { showBotItem } from './use-bot-items'

export type BotItemViewRead = {
  item: BotItem | null
  events: BotItemEvent[]
  /** False while the item shows from its list row and its Activity is still being read. */
  eventsRead: boolean
  /** Older events wait behind Show earlier. */
  hasEarlier: boolean
  failed: boolean
  /** The host has no such item any more; the last read, if any, stays up. */
  deleted: boolean
  loadEarlier: () => void
  retry: () => void
}

type Loaded = {
  item: BotItem
  events: BotItemEvent[]
  earlierCursor: string | null
  eventsRead: boolean
  /** Size & cursor of the newest page, used to trim cached history on cache write without losing pagination. */
  newestPageSize?: number
  newestPageEarlierCursor?: string | null
}

// The items shown last, so reopening one (Back, then the same row; a step back) paints at once.
const SHOWN_LIMIT = 20
const DEFAULT_SHOWN_PAGE_SIZE = 50
const shown = new Map<string, Loaded>()

function trimLoadedToNewestPage(loaded: Loaded): Loaded {
  const limit = Math.max(DEFAULT_SHOWN_PAGE_SIZE, loaded.newestPageSize ?? DEFAULT_SHOWN_PAGE_SIZE)
  if (loaded.events.length <= limit) {
    return loaded
  }
  const trimmedEvents = loaded.events.slice(-limit)
  return {
    ...loaded,
    events: trimmedEvents,
    earlierCursor: loaded.newestPageEarlierCursor ?? trimmedEvents[0]?.id ?? loaded.earlierCursor
  }
}

function keepShown(key: string, loaded: Loaded | null): void {
  shown.delete(key)
  if (!loaded?.eventsRead) {
    return
  }
  shown.set(key, trimLoadedToNewestPage(loaded))
  const oldest = shown.keys().next().value
  if (shown.size > SHOWN_LIMIT && oldest !== undefined) {
    shown.delete(oldest)
  }
}

// Each open view's read of what changed, by item: a refusal that outlives the view it was sent from
// (Back, then the item again) re-reads the view open now.
const rereads = new Map<string, Set<() => void>>()

/** Re-reads what changed on the item in each of its open views, as a host's change notice does. */
export function rereadBotItemView(bot: BotRef, uid: string): void {
  rereads.get(`${botRefKey(bot)}\0${uid}`)?.forEach((reread) => reread())
}

/** `listed`: the item's list row, shown until the first read of its Activity lands. */
export function useBotItemView(
  bot: BotRef,
  uid: string,
  listed?: BotItem,
  decisionOnly = false
): BotItemViewRead {
  const { hostId, id, itemsPeopleScope } = bot
  const key = `${botRefKey(bot)}\0${uid}`
  const [loaded, setLoaded] = useState<Loaded | null>(
    () =>
      shown.get(key) ??
      (listed ? { item: listed, events: [], earlierCursor: null, eventsRead: false } : null)
  )
  const [failed, setFailed] = useState(false)
  const [deleted, setDeleted] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const current = useRef<Loaded | null>(null)
  useLayoutEffect(() => {
    current.current = loaded
    if (!itemsPeopleScope) {
      keepShown(key, deleted ? null : loaded)
    }
  }, [key, loaded, deleted, itemsPeopleScope])

  useEffect(() => {
    let live = true
    const ref = { hostId, id, itemsPeopleScope }
    // Only one read runs at a time; a change during it reads once more after.
    let running = false
    let again = false
    const read = async (): Promise<void> => {
      if (running) {
        again = true
        return
      }
      running = true
      try {
        const known = current.current
        if (!known?.eventsRead) {
          const page = await showBotItem(ref, uid, { newest: true })
          if (live) {
            setLoaded({
              item: page.item,
              events: page.events,
              earlierCursor: page.earlierCursor ?? null,
              eventsRead: true,
              newestPageSize: page.events.length,
              newestPageEarlierCursor: page.earlierCursor ?? null
            })
          }
        } else {
          // Changes since: only the events after the newest one shown.
          let after = known.events.at(-1)?.id
          let item = known.item
          const added: BotItemEvent[] = []
          for (;;) {
            const page = await showBotItem(ref, uid, after ? { after } : { newest: true })
            item = page.item
            added.push(...page.events.filter((event) => event.id !== after))
            if (!page.nextCursor || !after) {
              break
            }
            after = page.nextCursor
          }
          if (live) {
            setLoaded((prev) => withChanges(prev, item, added))
          }
        }
        if (live) {
          setFailed(false)
        }
      } catch (error) {
        if (live && isItemGone(error)) {
          if (itemsPeopleScope) {
            setLoaded(null)
          }
          setDeleted(true)
        } else {
          console.warn('[bots] items: reading an item failed', error)
          if (live) {
            setFailed(true)
          }
        }
      }
      // After the catch, so no error skips it (no finally: the React Compiler can't take one).
      running = false
      if (again && live) {
        again = false
        void read()
      }
    }
    void read()
    // Automations too: a linked wait that ends or is cancelled leaves the header.
    const stop = itemsPeopleScope
      ? onPeopleBotItemsChanged(itemsPeopleScope, () => void read())
      : onBotsChanged(
          (_, scope) => {
            if (!decisionOnly || botItemsNoticeParts(scope, id)?.includes(uid) !== false) {
              void read()
            }
          },
          hostId,
          {
            botId: id,
            kinds: decisionOnly ? ['items'] : ['items', 'workers', 'automations']
          }
        )
    const reread = (): void => void read()
    const viewKey = key
    const views = rereads.get(viewKey) ?? new Set()
    views.add(reread)
    rereads.set(viewKey, views)
    return () => {
      live = false
      stop?.()
      views.delete(reread)
      if (views.size === 0 && rereads.get(viewKey) === views) {
        rereads.delete(viewKey)
      }
    }
  }, [hostId, id, itemsPeopleScope, key, uid, attempt, decisionOnly])

  const loadEarlier = useCallback(() => {
    const before = current.current?.earlierCursor
    if (!before) {
      return
    }
    void showBotItem({ hostId, id, itemsPeopleScope }, uid, { newest: true, before })
      .then((page) =>
        setLoaded((prev) =>
          prev
            ? {
                ...prev,
                events: mergeBotItemEvents(page.events, prev.events),
                earlierCursor: page.earlierCursor ?? null
              }
            : prev
        )
      )
      .catch((error: unknown) => {
        console.warn('[bots] items: reading earlier activity failed', error)
        setFailed(true)
      })
  }, [hostId, id, itemsPeopleScope, uid])

  return {
    item: loaded?.item ?? null,
    events: loaded?.events ?? [],
    eventsRead: loaded?.eventsRead ?? false,
    hasEarlier: Boolean(loaded?.earlierCursor),
    failed: failed && !deleted,
    deleted,
    loadEarlier,
    retry: () => setAttempt((value) => value + 1)
  }
}

/** A re-read that changed nothing keeps the shown state, so the open item doesn't redraw. */
function withChanges(prev: Loaded | null, item: BotItem, added: BotItemEvent[]): Loaded | null {
  if (!prev) {
    return prev
  }
  if (item.version < prev.item.version) {
    return prev
  }
  const events = added.length > 0 ? mergeBotItemEvents(prev.events, added) : prev.events
  const sameItem = JSON.stringify(item) === JSON.stringify(prev.item)
  if (sameItem && events.length === prev.events.length) {
    return prev
  }
  return { ...prev, item: sameItem ? prev.item : item, events }
}

function isItemGone(error: unknown): boolean {
  return error instanceof RuntimeRpcCallError && error.code === 'not_found'
}
