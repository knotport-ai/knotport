// Batched host-verified resolution for `[title](item:<n>)` Markdown task links.
// Same-owner tasks (including another bot's) resolve to clickable targets; unknown, deleted,
// or inaccessible (other-user) tasks resolve to null and degrade cleanly to plain text.
import { createContext, useEffect, useSyncExternalStore } from 'react'
import { callBotRpc, type BotRef } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { SharedTaskLinkTarget } from '../../../../../shared/bots/shared-task-approval'

export type BotItemLinkHome = { bot: BotRef; group: boolean }

/** Provided by BotItemView so item links resolve even in popovers opened outside a bot workspace. */
export const BotItemLinkHomeContext = createContext<BotItemLinkHome | null>(null)

type CacheEntry =
  | { state: 'pending' }
  | { state: 'resolved'; target: SharedTaskLinkTarget | null }

const cache = new Map<string, CacheEntry>()
const listeners = new Set<() => void>()
const pendingBatches = new Map<string, { bot: BotRef; numbers: Set<number> }>()
let scheduled = false
let unsubscribeBotsChanged: (() => void) | null = null

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

function scopeKey(bot: BotRef): string {
  const people = bot.itemsPeopleScope ? JSON.stringify(bot.itemsPeopleScope) : ''
  return `${bot.hostId}\u0000${bot.id}\u0000${people}`
}

function entryKey(bot: BotRef, number: number): string {
  return `${scopeKey(bot)}\u0000${number}`
}

function flushBatches(): void {
  scheduled = false
  const batches = [...pendingBatches.entries()]
  pendingBatches.clear()
  for (const [, batch] of batches) {
    const numbers = [...batch.numbers]
    if (numbers.length === 0) {
      continue
    }
    void callBotRpc<{ links: Record<string, SharedTaskLinkTarget | null> }>(
      batch.bot,
      'bots.items.owner.resolveLinks',
      {
        botId: batch.bot.id,
        numbers
      }
    )
      .then((response) => {
        for (const number of numbers) {
          const target = response?.links?.[String(number)] ?? null
          cache.set(entryKey(batch.bot, number), { state: 'resolved', target })
        }
        notify()
      })
      .catch(() => {
        for (const number of numbers) {
          cache.set(entryKey(batch.bot, number), { state: 'resolved', target: null })
        }
        notify()
      })
  }
}

function ensureResolution(bot: BotRef, number: number): void {
  const key = entryKey(bot, number)
  if (cache.has(key)) {
    return
  }
  cache.set(key, { state: 'pending' })
  const batchKey = scopeKey(bot)
  let batch = pendingBatches.get(batchKey)
  if (!batch) {
    batch = { bot, numbers: new Set() }
    pendingBatches.set(batchKey, batch)
  }
  batch.numbers.add(number)
  if (!scheduled) {
    scheduled = true
    queueMicrotask(flushBatches)
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1 && typeof window !== 'undefined') {
    unsubscribeBotsChanged = onBotsChanged(
      () => {
        cache.clear()
        notify()
      },
      undefined,
      { kinds: ['items'] }
    )
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      unsubscribeBotsChanged?.()
      unsubscribeBotsChanged = null
    }
  }
}

/** Invalidates a single link entry (e.g. if a task was deleted between render and click). */
export function markBotItemLinkMissing(bot: BotRef, number: number): void {
  cache.set(entryKey(bot, number), { state: 'resolved', target: null })
  notify()
}

/** Resets cached link resolutions (for tests). */
export function resetBotItemLinkResolutionCache(): void {
  cache.clear()
  pendingBatches.clear()
  scheduled = false
  notify()
}

/**
 * Returns the verified task target for `item:<number>` in `home`, or null if unknown/deleted/inaccessible.
 * Fail-closed: returns null while resolving so inaccessible links never flash clickable.
 */
export function useResolvedBotItemLink(
  home: BotItemLinkHome | null,
  number: number
): SharedTaskLinkTarget | null {
  const key = home ? entryKey(home.bot, number) : null
  const entry = useSyncExternalStore(
    subscribe,
    () => (key ? (cache.get(key) ?? null) : null),
    () => null
  )
  useEffect(() => {
    if (home && !cache.has(entryKey(home.bot, number))) {
      ensureResolution(home.bot, number)
    }
  }, [home, number, entry])
  return entry?.state === 'resolved' ? entry.target : null
}
