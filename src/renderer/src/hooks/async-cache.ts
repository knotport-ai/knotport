// The values behind `useCachedAsync` and the loads that bring them: one entry per scope, where the newest
// load's result counts.
import { structuralValuesEqual } from '../../../shared/collections/structural-value-equality'
import {
  failedAnswer,
  isLoadOwned,
  NO_ANSWER,
  tellAnswer,
  type AnswerOwners,
  type CachedAnswer
} from './cached-read-answer'

/** The last value loaded, which a refresh or a failure leaves in place, or none yet. */
type LoadedValue<T> = { loaded: true; data: T } | { loaded: false; data: undefined }

export type CachedAsyncSnapshot<T> = LoadedValue<T> & {
  /** Why the latest load failed; null once one succeeds. */
  error: unknown
  /** A refresh someone asked for is running. The check on coming back stays silent. */
  refreshing: boolean
  /** How many loads have succeeded, which tells an answer read just now from a remembered one. */
  reads: number
}

export type Fetcher<T> = (last: T | undefined) => Promise<T>

type CacheEntry<T> = {
  snapshot: CachedAsyncSnapshot<T>
  /** What `read` says beyond the snapshot, which leaves some failures to their callers. */
  answer: CachedAnswer
  untold: boolean
  fetcher: Fetcher<T> | null
  askAgain: () => void
  /** The load whose result counts; an older one that finishes late is dropped. */
  run: number
  pending: Promise<void> | null
  /** That load is still out. `pending` also stays after one that failed before it gave a promise. */
  running: boolean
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
  /** Told when `read` can have changed, which the listeners above have no part in. */
  answerListeners: Map<string, Set<() => void>>
  owners: AnswerOwners
}

/** Whose value it is. The host is required so one computer's data never shows for another. */
export type AsyncCacheScope = {
  host: string
  /** Tells apart several values of one host, such as one per project or signed-in account. */
  key?: string
}

export const EMPTY_SNAPSHOT: CachedAsyncSnapshot<never> = {
  data: undefined,
  loaded: false,
  error: null,
  refreshing: false,
  reads: 0
}

// A host that is gone leaves its values behind, so the oldest unwatched ones make room.
const MAX_ENTRIES_PER_CACHE = 64

export function createAsyncCache<T>(): AsyncCache<T> {
  return {
    entries: new Map(),
    listeners: new Map(),
    answerListeners: new Map(),
    owners: new Map()
  }
}

export function entryId({ host, key = '' }: AsyncCacheScope): string {
  return JSON.stringify([host, key])
}

function publish<T>(
  cache: AsyncCache<T>,
  id: string,
  entry: CacheEntry<T>,
  next: CachedAsyncSnapshot<T>,
  answer: CachedAnswer
): void {
  const { snapshot } = entry
  const sameAnswer =
    entry.answer.failure === answer.failure && entry.answer.refreshing === answer.refreshing
  const sameSnapshot =
    Object.is(snapshot.data, next.data) &&
    snapshot.loaded === next.loaded &&
    Object.is(snapshot.error, next.error) &&
    snapshot.refreshing === next.refreshing &&
    snapshot.reads === next.reads
  if (!sameAnswer) {
    entry.answer = answer
  }
  if (!sameSnapshot) {
    entry.snapshot = next
    for (const listener of cache.listeners.get(id) ?? []) {
      listener()
    }
  }
  if (!sameAnswer) {
    tellAnswer(cache, id)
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
    answer: NO_ANSWER,
    untold: false,
    fetcher: null,
    askAgain: () => {
      if (entry.running) {
        publish(cache, id, entry, entry.snapshot, { ...entry.answer, refreshing: true })
      } else if (entry.fetcher) {
        void loadEntry(cache, id, entry.fetcher, { refreshing: true, revision: entry.revision })
      }
    },
    run: 0,
    pending: null,
    running: false,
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

export function loadEntry<T>(
  cache: AsyncCache<T>,
  id: string,
  fetcher: Fetcher<T>,
  {
    refreshing,
    revision,
    quiet = false
  }: { refreshing: boolean; revision: unknown; quiet?: boolean }
): Promise<void> {
  const entry = ensureEntry(cache, id)
  const run = ++entry.run
  // Someone who has gone since waits no more, and asks for nobody.
  const awaited = (refreshing || (entry.running && entry.answer.refreshing)) && cache.owners.has(id)
  entry.revision = revision
  entry.fetcher = fetcher
  entry.running = true
  entry.quiet = quiet
  entry.abandoned = false
  publish(
    cache,
    id,
    entry,
    { ...entry.snapshot, refreshing },
    { ...entry.answer, refreshing: awaited }
  )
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
      entry.running = false
      const answer = failure ? failedAnswer(cache, id, entry, failure.error) : NO_ANSWER
      publish(cache, id, entry, next(entry.snapshot), answer)
      if (!failure || !isLoadOwned(cache, id, entry)) {
        entry.fetcher = null
      }
      if (quiet && failure) {
        throw failure.error
      }
    }
  })()
  entry.pending = pending
  return pending
}

/** Leaves what was loaded and drops a load already running, whatever it answers. */
export function dropLoad<T>(cache: AsyncCache<T>, id: string): void {
  const entry = cache.entries.get(id)
  if (entry?.pending) {
    entry.run++
    entry.pending = null
    entry.running = false
    publish(
      cache,
      id,
      entry,
      { ...entry.snapshot, refreshing: false },
      { ...entry.answer, refreshing: false }
    )
  }
}

/** Puts `data` in place of whatever was loaded. A load already running is dropped: it is older. */
export function storeValue<T>(cache: AsyncCache<T>, id: string, data: T): void {
  dropLoad(cache, id)
  const entry = ensureEntry(cache, id)
  publish(cache, id, entry, loadedSnapshot(data, entry.snapshot.reads), NO_ANSWER)
}

/**
 * Forgets every value and drops the loads still running, for values that must not outlive something
 * such as a sign-in. Whoever still shows one moves to a new scope, which loads for itself.
 */
export function clearAsyncCache<T>(cache: AsyncCache<T>): void {
  for (const [id, entry] of cache.entries) {
    // On its own, that `read` stops waiting tells nobody: they would find the value gone early.
    entry.answer = NO_ANSWER
    dropLoad(cache, id)
  }
  cache.entries.clear()
}
