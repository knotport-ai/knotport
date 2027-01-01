// The last value a Settings page (or any page that unmounts) loaded, kept while the page is away.
// Coming back shows that value in the first frame and checks for a newer one behind it, so the page
// never replays "Loading…" and then grows.
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type SetStateAction
} from 'react'
import { readStateFrom, type ReadState } from '../lib/read-state/make-read-state'
import { useReadOwner } from '../lib/read-state/use-read-owner'
import {
  dropLoad,
  EMPTY_SNAPSHOT,
  entryId,
  loadEntry,
  storeValue,
  type AsyncCache,
  type AsyncCacheScope,
  type CachedAsyncSnapshot,
  type Fetcher
} from './async-cache'
import { claimAnswer, NO_ANSWER, type AnswerSubject, type CachedAnswer } from './cached-read-answer'

export {
  clearAsyncCache,
  createAsyncCache,
  type AsyncCache,
  type AsyncCacheScope
} from './async-cache'

type CachedAsyncResult<T> = CachedAsyncSnapshot<T> & {
  /**
   * What is known, in the shape every shared read has; null while `enabled` is off. It also tells what
   * the fields beside it leave out: a failed recheck, and a load refused with null.
   */
  read: ReadState<T> | null
  /** Nothing has loaded and nothing has failed yet: the only time to show a skeleton. */
  loading: boolean
  /** A load has succeeded since this component opened the scope, so `data` isn't only remembered. */
  upToDate: boolean
  /** Loads again and marks `refreshing` meanwhile. Never rejects; a failure lands in `error`. */
  refresh: () => Promise<void>
  /**
   * Loads again without a sign of it, to follow something that changes by itself. A failure is only the
   * caller's: it rejects, and what has loaded stays as it is. A newer load takes over like any other.
   */
  recheck: () => Promise<void>
  /**
   * Shows a value that came another way, such as an action's answer. A load already running is dropped,
   * as it may have read the value from before the action. An updater changes only what has loaded.
   */
  update: (next: SetStateAction<T>) => void
}

function useCacheSubscription<T>(
  cache: AsyncCache<T>,
  id: string
): (listener: () => void) => () => void {
  return useCallback(
    (listener: () => void) => {
      const listeners = cache.listeners.get(id) ?? new Set()
      cache.listeners.set(id, listeners)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          cache.listeners.delete(id)
          const entry = cache.entries.get(id)
          if (entry) {
            entry.abandoned = true
          }
        }
      }
    },
    [cache, id]
  )
}

function useCacheSnapshot<T>(cache: AsyncCache<T>, id: string): CachedAsyncSnapshot<T> {
  const subscribe = useCacheSubscription(cache, id)
  return useSyncExternalStore(subscribe, () => cache.entries.get(id)?.snapshot ?? EMPTY_SNAPSHOT)
}

function useCacheAnswer<T>(cache: AsyncCache<T>, id: string): CachedAnswer {
  const subscribe = useCallback(
    (listener: () => void) => {
      const listeners = cache.answerListeners.get(id) ?? new Set()
      cache.answerListeners.set(id, listeners)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          cache.answerListeners.delete(id)
        }
      }
    },
    [cache, id]
  )
  return useSyncExternalStore(subscribe, () => cache.entries.get(id)?.answer ?? NO_ANSWER)
}

/**
 * Reads `cache` for `scope` and loads it in the background each time the component mounts or the scope
 * changes. Components sharing a scope share one load. `fetcher` is given the last value loaded, if any.
 */
export function useCachedAsync<T>(
  cache: AsyncCache<T>,
  scope: AsyncCacheScope,
  fetcher: Fetcher<T>,
  {
    enabled = true,
    available = true,
    revision
  }: {
    /**
     * Off, nothing loads or shows, and an answer still on its way is dropped. Components sharing a scope
     * switch together.
     */
    enabled?: boolean
    /**
     * Whether it can be asked now, such as whether its computer is connected. While it can't, this
     * component asks nothing and `read` is `away`; the other fields are as with `enabled` off. Those
     * sharing a scope should agree on it. One that says no never drops a load another one shows.
     */
    available?: boolean
    /** Loads again whenever this changes, such as a push saying the value is out of date. */
    revision?: unknown
  } = {}
): CachedAsyncResult<T> {
  const id = entryId(scope)
  const cached = useCacheSnapshot(cache, id)
  const answer = useCacheAnswer(cache, id)
  const asks = enabled && available
  const snapshot = asks ? cached : EMPTY_SNAPSHOT
  const [opened, setOpened] = useState({ id, reads: cached.reads })
  if (opened.id !== id) {
    setOpened({ id, reads: cached.reads })
  }
  const subject = useMemo(
    (): AnswerSubject | null => (asks ? { cache, id, revision } : null),
    [asks, cache, id, revision]
  )
  useReadOwner(subject, claimAnswer)
  // A `refresh` from before it became unavailable must not ask either.
  const away = useRef(!available)
  useInsertionEffect(() => {
    away.current = !available
  }, [available])
  // The fetcher itself: a retry asks for the scope it was given with, not for the one open by then.
  const latestFetcher = useEffectEvent(() => fetcher)
  useEffect(() => {
    if (!enabled || (!available && !cache.owners.has(id))) {
      dropLoad(cache, id)
    }
    if (!enabled || !available) {
      return
    }
    // A load another component started answers this one too, but not one left over from an earlier visit
    // or from before the revision changed.
    const entry = cache.entries.get(id)
    if (!entry?.pending || entry.quiet || entry.abandoned || !Object.is(entry.revision, revision)) {
      void loadEntry(cache, id, latestFetcher(), { refreshing: false, revision })
    } else if (!entry.fetcher) {
      entry.fetcher = latestFetcher()
    }
  }, [cache, id, enabled, available, revision])
  const refresh = useCallback(
    () =>
      asks && !away.current
        ? loadEntry(cache, id, fetcher, { refreshing: true, revision })
        : Promise.resolve(),
    [cache, id, asks, fetcher, revision]
  )
  const recheck = useCallback(
    () =>
      asks && !away.current
        ? loadEntry(cache, id, fetcher, { refreshing: false, revision, quiet: true })
        : Promise.resolve(),
    [cache, id, asks, fetcher, revision]
  )
  const update = useCallback(
    (next: SetStateAction<T>) => {
      const current = cache.entries.get(id)?.snapshot
      if (!isUpdater(next)) {
        storeValue(cache, id, next)
      } else if (current?.loaded) {
        storeValue(cache, id, next(current.data))
      }
    },
    [cache, id]
  )
  const { loaded, data } = snapshot
  const { failure, refreshing } = answer
  const read = useMemo(
    () =>
      enabled
        ? readStateFrom({ available, answer: loaded ? { value: data } : null, failure, refreshing })
        : null,
    [enabled, available, loaded, data, failure, refreshing]
  )
  return {
    ...snapshot,
    read,
    loading: asks && !snapshot.loaded && snapshot.error === null,
    upToDate: asks && opened.id === id && snapshot.reads > opened.reads,
    refresh,
    recheck,
    update
  }
}

/** Cached values are data, so a function is always React's updater form. */
function isUpdater<T>(next: SetStateAction<T>): next is (value: T) => T {
  return typeof next === 'function'
}

/**
 * `useState` that outlives the component, for a value a stream or several actions write. `initial`
 * stands in until the first write, and the third item says whether there was one. A setter keeps
 * writing to the scope it was made for, so a late answer lands on its own host.
 */
export function useCachedState<T>(
  cache: AsyncCache<T>,
  scope: AsyncCacheScope,
  initial: T
): [value: T, setValue: (next: SetStateAction<T>) => void, loaded: boolean] {
  const id = entryId(scope)
  const snapshot = useCacheSnapshot(cache, id)
  const setValue = useCallback(
    (next: SetStateAction<T>) => {
      const current = cache.entries.get(id)?.snapshot
      storeValue(cache, id, isUpdater(next) ? next(current?.loaded ? current.data : initial) : next)
    },
    [cache, id, initial]
  )
  return [snapshot.loaded ? snapshot.data : initial, setValue, snapshot.loaded]
}
