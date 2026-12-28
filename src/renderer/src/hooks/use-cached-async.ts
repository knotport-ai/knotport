// The last value a Settings page (or any page that unmounts) loaded, kept while the page is away.
// Coming back shows that value in the first frame and checks for a newer one behind it, so the page
// never replays "Loading…" and then grows.
import { useCallback, useEffect, useEffectEvent, useSyncExternalStore } from 'react'
import { structuralValuesEqual } from '../../../shared/collections/structural-value-equality'

type CachedAsyncSnapshot<T> = {
  /** The last value loaded. A refresh or a failure leaves it in place. */
  data: T | undefined
  /** Whether any load has succeeded, since `undefined` can be a real value. */
  loaded: boolean
  /** Why the latest load failed; null once one succeeds. */
  error: unknown
  /** A refresh someone asked for is running. The check on coming back stays silent. */
  refreshing: boolean
}

type CacheEntry<T> = {
  snapshot: CachedAsyncSnapshot<T>
  /** The load whose result counts; an older one that finishes late is dropped. */
  run: number
  pending: Promise<void> | null
}

/** Create one per kind of value, in module scope. Not for secrets: values stay in memory. */
export type AsyncCache<T> = {
  entries: Map<string, CacheEntry<T>>
  listeners: Map<string, Set<() => void>>
}

/** Whose value it is. The host is required so one computer's data never shows for another. */
export type AsyncCacheScope = {
  host: string
  /** Tells apart several values of one host, such as one per project or signed-in account. */
  key?: string
}

type CachedAsyncResult<T> = CachedAsyncSnapshot<T> & {
  /** Nothing has loaded and nothing has failed yet: the only time to show a skeleton. */
  loading: boolean
  /** Loads again and marks `refreshing` meanwhile. Never rejects; a failure lands in `error`. */
  refresh: () => Promise<void>
}

const EMPTY_SNAPSHOT: CachedAsyncSnapshot<never> = {
  data: undefined,
  loaded: false,
  error: null,
  refreshing: false
}

// A host that is gone leaves its values behind, so the oldest unwatched ones make room.
const MAX_ENTRIES_PER_CACHE = 64

export function createAsyncCache<T>(): AsyncCache<T> {
  return { entries: new Map(), listeners: new Map() }
}

function entryId({ host, key = '' }: AsyncCacheScope): string {
  return JSON.stringify([host, key])
}

function publish<T>(
  cache: AsyncCache<T>,
  id: string,
  entry: CacheEntry<T>,
  next: CachedAsyncSnapshot<T>
): void {
  const { snapshot } = entry
  if (
    Object.is(snapshot.data, next.data) &&
    snapshot.loaded === next.loaded &&
    Object.is(snapshot.error, next.error) &&
    snapshot.refreshing === next.refreshing
  ) {
    return
  }
  entry.snapshot = next
  for (const listener of cache.listeners.get(id) ?? []) {
    listener()
  }
}

function ensureEntry<T>(cache: AsyncCache<T>, id: string): CacheEntry<T> {
  const existing = cache.entries.get(id)
  if (existing) {
    return existing
  }
  if (cache.entries.size >= MAX_ENTRIES_PER_CACHE) {
    for (const [oldId, old] of cache.entries) {
      if (!cache.listeners.has(oldId) && !old.pending) {
        cache.entries.delete(oldId)
        break
      }
    }
  }
  const entry: CacheEntry<T> = { snapshot: EMPTY_SNAPSHOT, run: 0, pending: null }
  cache.entries.set(id, entry)
  return entry
}

function load<T>(
  cache: AsyncCache<T>,
  id: string,
  fetcher: () => Promise<T>,
  refreshing: boolean
): Promise<void> {
  const entry = ensureEntry(cache, id)
  const run = ++entry.run
  publish(cache, id, entry, { ...entry.snapshot, refreshing })
  const pending = (async (): Promise<void> => {
    let next: (current: CachedAsyncSnapshot<T>) => CachedAsyncSnapshot<T>
    try {
      const value = await fetcher()
      next = (current) => ({
        // An equal answer keeps the old object, so nothing below it renders again.
        data: current.loaded && structuralValuesEqual(current.data, value) ? current.data : value,
        loaded: true,
        error: null,
        refreshing: false
      })
    } catch (error) {
      next = (current) => ({ ...current, error, refreshing: false })
    }
    if (entry.run === run) {
      entry.pending = null
      publish(cache, id, entry, next(entry.snapshot))
    }
  })()
  entry.pending = pending
  return pending
}

/**
 * Reads `cache` for `scope` and loads it in the background each time the component mounts or the scope
 * changes. Components sharing a scope share one load.
 */
export function useCachedAsync<T>(
  cache: AsyncCache<T>,
  scope: AsyncCacheScope,
  fetcher: () => Promise<T>,
  { enabled = true }: { enabled?: boolean } = {}
): CachedAsyncResult<T> {
  const id = entryId(scope)
  const subscribe = useCallback(
    (listener: () => void) => {
      const listeners = cache.listeners.get(id) ?? new Set()
      cache.listeners.set(id, listeners)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          cache.listeners.delete(id)
        }
      }
    },
    [cache, id]
  )
  const snapshot = useSyncExternalStore(
    subscribe,
    () => cache.entries.get(id)?.snapshot ?? EMPTY_SNAPSHOT
  )
  const fetchLatest = useEffectEvent(fetcher)
  useEffect(() => {
    if (enabled && !cache.entries.get(id)?.pending) {
      void load(cache, id, () => fetchLatest(), false)
    }
  }, [cache, id, enabled])
  const refresh = useCallback(() => load(cache, id, fetcher, true), [cache, id, fetcher])
  return { ...snapshot, loading: !snapshot.loaded && snapshot.error === null, refresh }
}
