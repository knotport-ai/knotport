// The last value a Settings page (or any page that unmounts) loaded, kept while the page is away.
// Coming back shows that value in the first frame and checks for a newer one behind it, so the page
// never replays "Loading…" and then grows.
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
  type SetStateAction
} from 'react'
import { structuralValuesEqual } from '../../../shared/collections/structural-value-equality'

/** The last value loaded, which a refresh or a failure leaves in place, or none yet. */
type LoadedValue<T> = { loaded: true; data: T } | { loaded: false; data: undefined }

type CachedAsyncSnapshot<T> = LoadedValue<T> & {
  /** Why the latest load failed; null once one succeeds. */
  error: unknown
  /** A refresh someone asked for is running. The check on coming back stays silent. */
  refreshing: boolean
  /** How many loads have succeeded, which tells an answer read just now from a remembered one. */
  reads: number
}

type CacheEntry<T> = {
  snapshot: CachedAsyncSnapshot<T>
  /** The load whose result counts; an older one that finishes late is dropped. */
  run: number
  pending: Promise<void> | null
  /** What the latest load was asked for; a load for an older revision doesn't answer a newer one. */
  revision: unknown
  /** The latest load tells only its caller when it fails, so nobody else may wait for it. */
  quiet: boolean
  /** Everyone who asked for the latest load has gone, so the next visit asks for itself. */
  abandoned: boolean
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

const EMPTY_SNAPSHOT: CachedAsyncSnapshot<never> = {
  data: undefined,
  loaded: false,
  error: null,
  refreshing: false,
  reads: 0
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
    snapshot.refreshing === next.refreshing &&
    snapshot.reads === next.reads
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
  const entry: CacheEntry<T> = {
    snapshot: EMPTY_SNAPSHOT,
    run: 0,
    pending: null,
    revision: undefined,
    quiet: false,
    abandoned: false
  }
  cache.entries.set(id, entry)
  return entry
}

function loadedSnapshot<T>(data: T, reads: number): CachedAsyncSnapshot<T> {
  return { data, loaded: true, error: null, refreshing: false, reads }
}

function load<T>(
  cache: AsyncCache<T>,
  id: string,
  fetcher: (last: T | undefined) => Promise<T>,
  {
    refreshing,
    revision,
    quiet = false
  }: { refreshing: boolean; revision: unknown; quiet?: boolean }
): Promise<void> {
  const entry = ensureEntry(cache, id)
  const run = ++entry.run
  entry.revision = revision
  entry.quiet = quiet
  entry.abandoned = false
  publish(cache, id, entry, { ...entry.snapshot, refreshing })
  const pending = (async (): Promise<void> => {
    let next: (current: CachedAsyncSnapshot<T>) => CachedAsyncSnapshot<T>
    let failure: { error: unknown } | null = null
    try {
      const value = await fetcher(entry.snapshot.data)
      // An equal value keeps the old object, so nothing below it renders again.
      next = (current) =>
        loadedSnapshot(
          current.loaded && structuralValuesEqual(current.data, value) ? current.data : value,
          current.reads + 1
        )
    } catch (error) {
      failure = { error }
      next = (current) => ({
        ...current,
        error: quiet && current.loaded ? current.error : error,
        refreshing: false
      })
    }
    if (entry.run === run) {
      entry.pending = null
      publish(cache, id, entry, next(entry.snapshot))
      if (quiet && failure) {
        throw failure.error
      }
    }
  })()
  entry.pending = pending
  return pending
}

/** Leaves what was loaded and drops a load already running, whatever it answers. */
function dropLoad<T>(cache: AsyncCache<T>, id: string): void {
  const entry = cache.entries.get(id)
  if (entry?.pending) {
    entry.run++
    entry.pending = null
    publish(cache, id, entry, { ...entry.snapshot, refreshing: false })
  }
}

/** Puts `data` in place of whatever was loaded. A load already running is dropped: it is older. */
function store<T>(cache: AsyncCache<T>, id: string, data: T): void {
  dropLoad(cache, id)
  const entry = ensureEntry(cache, id)
  publish(cache, id, entry, loadedSnapshot(data, entry.snapshot.reads))
}

/**
 * Forgets every value and drops the loads still running, for values that must not outlive something
 * such as a sign-in. Whoever still shows one moves to a new scope, which loads for itself.
 */
export function clearAsyncCache<T>(cache: AsyncCache<T>): void {
  for (const id of cache.entries.keys()) {
    dropLoad(cache, id)
  }
  cache.entries.clear()
}

function useCacheSnapshot<T>(cache: AsyncCache<T>, id: string): CachedAsyncSnapshot<T> {
  const subscribe = useCallback(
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
  return useSyncExternalStore(subscribe, () => cache.entries.get(id)?.snapshot ?? EMPTY_SNAPSHOT)
}

/**
 * Reads `cache` for `scope` and loads it in the background each time the component mounts or the scope
 * changes. Components sharing a scope share one load. `fetcher` is given the last value loaded, if any.
 */
export function useCachedAsync<T>(
  cache: AsyncCache<T>,
  scope: AsyncCacheScope,
  fetcher: (last: T | undefined) => Promise<T>,
  {
    enabled = true,
    revision
  }: {
    /**
     * Off, nothing loads or shows, and an answer still on its way is dropped. Components sharing a scope
     * switch together.
     */
    enabled?: boolean
    /** Loads again whenever this changes, such as a push saying the value is out of date. */
    revision?: unknown
  } = {}
): CachedAsyncResult<T> {
  const id = entryId(scope)
  const cached = useCacheSnapshot(cache, id)
  const snapshot = enabled ? cached : EMPTY_SNAPSHOT
  const [opened, setOpened] = useState({ id, reads: cached.reads })
  if (opened.id !== id) {
    setOpened({ id, reads: cached.reads })
  }
  const fetchLatest = useEffectEvent(fetcher)
  useEffect(() => {
    if (!enabled) {
      dropLoad(cache, id)
      return
    }
    // A load another component started answers this one too, but not one left over from an earlier visit
    // or from before the revision changed.
    const entry = cache.entries.get(id)
    if (!entry?.pending || entry.quiet || entry.abandoned || !Object.is(entry.revision, revision)) {
      void load(cache, id, (last) => fetchLatest(last), { refreshing: false, revision })
    }
  }, [cache, id, enabled, revision])
  const refresh = useCallback(
    () => (enabled ? load(cache, id, fetcher, { refreshing: true, revision }) : Promise.resolve()),
    [cache, id, enabled, fetcher, revision]
  )
  const recheck = useCallback(
    () =>
      enabled
        ? load(cache, id, fetcher, { refreshing: false, revision, quiet: true })
        : Promise.resolve(),
    [cache, id, enabled, fetcher, revision]
  )
  const update = useCallback(
    (next: SetStateAction<T>) => {
      const current = cache.entries.get(id)?.snapshot
      if (!isUpdater(next)) {
        store(cache, id, next)
      } else if (current?.loaded) {
        store(cache, id, next(current.data))
      }
    },
    [cache, id]
  )
  return {
    ...snapshot,
    loading: enabled && !snapshot.loaded && snapshot.error === null,
    upToDate: enabled && opened.id === id && snapshot.reads > opened.reads,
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
      store(cache, id, isUpdater(next) ? next(current?.loaded ? current.data : initial) : next)
    },
    [cache, id, initial]
  )
  return [snapshot.loaded ? snapshot.data : initial, setValue, snapshot.loaded]
}
