// Batched host-verified resolution for `[title](item:<n>)` Markdown task links.
// Same-owner tasks (including another bot's) resolve to clickable targets; unknown, deleted,
// or inaccessible (other-user) tasks resolve to null and degrade cleanly to plain text.
import { createContext, useEffect, useState, useSyncExternalStore } from 'react'
import { botRefKey, callBotRpc, type BotRef } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { useAppStore } from '@/store'
import type { SharedTaskLinkTarget } from '../../../../../shared/bots/shared-task-approval'

export type BotItemLinkHome = { bot: BotRef; group: boolean }

/** Provided by BotItemView so item links resolve even in popovers opened outside a bot workspace. */
export const BotItemLinkHomeContext = createContext<BotItemLinkHome | null>(null)

type CacheEntry = { state: 'pending' } | { state: 'resolved'; target: SharedTaskLinkTarget | null }

// Each invalidation needs a new snapshot even if a previous read is still pending.
let pending: CacheEntry = { state: 'pending' }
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

function flushBatches(): void {
  scheduled = false
  const batches = [...pendingBatches.entries()]
  pendingBatches.clear()
  const request = pending
  for (const [scope, batch] of batches) {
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
      .catch(() => null)
      .then((response) => {
        for (const number of numbers) {
          const key = entryKey(scope, number)
          // A newer read or a confirmed deletion supersedes the entire old result.
          if (cache.get(key) === request) {
            const target = response?.links?.[String(number)] ?? null
            cache.set(key, { state: 'resolved', target })
          }
        }
        notify()
      })
  }
}

function entryKey(scope: string, number: number): string {
  return `${scope}:${number}`
}

function ensureResolution(bot: BotRef, scope: string, number: number): void {
  const key = entryKey(scope, number)
  if (cache.has(key)) {
    return
  }
  cache.set(key, pending)
  let batch = pendingBatches.get(scope)
  if (!batch) {
    batch = { bot, numbers: new Set() }
    pendingBatches.set(scope, batch)
  }
  batch.numbers.add(number)
  if (!scheduled) {
    scheduled = true
    queueMicrotask(flushBatches)
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!unsubscribeBotsChanged && typeof window !== 'undefined') {
    unsubscribeBotsChanged = onBotsChanged(resetBotItemLinkResolutionCache, undefined, {
      kinds: ['items']
    })
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      // A Markdown rerender can replace every link in one commit. Keep listening
      // across that handoff, but never reuse a result after we stop observing edits.
      queueMicrotask(() => {
        if (listeners.size === 0) {
          unsubscribeBotsChanged?.()
          unsubscribeBotsChanged = null
          resetBotItemLinkResolutionCache()
        }
      })
    }
  }
}

export function resetBotItemLinkResolutionCache(): void {
  pending = { state: 'pending' }
  cache.clear()
  pendingBatches.clear()
  scheduled = false
  notify()
}

export function useResolvedBotItemLink(
  home: BotItemLinkHome | null,
  number: number,
  sessionId: string | undefined
): {
  target: SharedTaskLinkTarget | null
  revalidating: boolean
  isCurrent: () => boolean
  markMissing: () => boolean
} {
  const auth = useAppStore((state) => state.knotportProfileAuthStatus)
  const scope =
    home &&
    JSON.stringify([
      auth?.activeProfileId,
      auth?.state,
      auth?.cloud?.userId,
      auth?.cloud?.activeOrgId,
      sessionId,
      botRefKey(home.bot),
      home.group
    ])
  const key = scope && entryKey(scope, number)
  const entry = useSyncExternalStore(
    subscribe,
    () => (key ? (cache.get(key) ?? pending) : null),
    () => null
  )
  useEffect(() => {
    if (home && scope) {
      ensureResolution(home.bot, scope, number)
    }
  }, [home, scope, number, entry])

  // Only this mounted link can reserve its space. Never keep the old target during a read.
  const [shown, setShown] = useState<string | null>(null)
  const target = entry?.state === 'resolved' ? entry.target : null
  const revalidating = entry?.state === 'pending' && key === shown
  const next = target || revalidating ? key : null
  if (shown !== next) {
    setShown(next)
  }
  return {
    target,
    revalidating,
    isCurrent: () => !!key && cache.get(key) === entry,
    markMissing: () => {
      // A click can finish after a new resolution for the same number.
      if (!key || cache.get(key) !== entry) {
        return false
      }
      cache.set(key, { state: 'resolved', target: null })
      notify()
      return true
    }
  }
}
