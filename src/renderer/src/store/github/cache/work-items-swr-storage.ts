import type { GitHubWorkItem } from '../../../../../shared/github/work-items/work-item-types'
import type { CacheEntry } from './cache-model'

const WORK_ITEMS_CACHE_STORAGE_KEY = 'knotport.github.work-items-cache.v1'
const WORK_ITEMS_SNAPSHOT_STORAGE_KEY = 'knotport.github.work-items-snapshots.v1'

export const WORK_ITEMS_SWR_TTL_MS = 24 * 60 * 60 * 1000
export const WORK_ITEMS_SWR_MAX_ENTRIES = 64
export const WORK_ITEMS_SWR_MAX_BYTES = 1_500_000
const WORK_ITEMS_SNAPSHOT_MAX_ENTRIES = 16
const WORK_ITEMS_SNAPSHOT_MAX_BYTES = 500_000

type PersistedWorkItemEntry = {
  data: readonly GitHubWorkItem[]
  fetchedAt: number
  sourceBinding?: string
  sources?: CacheEntry<readonly GitHubWorkItem[]>['sources']
  issueSourceFellBack?: true
}

type PersistedWorkItemsSnapshot = {
  items: readonly GitHubWorkItem[]
  savedAt: number
  lastAccessedAt: number
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPersistedWorkItemEntry(value: unknown): value is PersistedWorkItemEntry {
  return (
    isRecord(value) &&
    Array.isArray(value.data) &&
    typeof value.fetchedAt === 'number' &&
    Number.isFinite(value.fetchedAt)
  )
}

function isPersistedSnapshot(value: unknown): value is PersistedWorkItemsSnapshot {
  return (
    isRecord(value) &&
    Array.isArray(value.items) &&
    typeof value.savedAt === 'number' &&
    Number.isFinite(value.savedAt) &&
    typeof value.lastAccessedAt === 'number' &&
    Number.isFinite(value.lastAccessedAt)
  )
}

export function workItemsSwrSnapshotKey(repoIds: readonly string[], query: string): string {
  const normalizedIds = [...new Set(repoIds)].sort()
  return JSON.stringify([normalizedIds, query.trim()])
}

/** Synchronously hydrate bounded, non-expired per-repo work-item cache entries for instant SWR first paint. */
export function loadPersistedWorkItemsCache(
  now = Date.now()
): Record<string, CacheEntry<readonly GitHubWorkItem[]>> {
  const storage = getStorage()
  if (!storage) {
    return {}
  }
  try {
    const raw = storage.getItem(WORK_ITEMS_CACHE_STORAGE_KEY)
    if (!raw) {
      return {}
    }
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) {
      return {}
    }
    const entries: [string, CacheEntry<readonly GitHubWorkItem[]>][] = []
    for (const [key, value] of Object.entries(parsed)) {
      if (!isPersistedWorkItemEntry(value)) {
        continue
      }
      if (now - value.fetchedAt >= WORK_ITEMS_SWR_TTL_MS) {
        continue
      }
      entries.push([
        key,
        {
          data: value.data,
          fetchedAt: value.fetchedAt,
          ...(value.sourceBinding ? { sourceBinding: value.sourceBinding } : {}),
          ...(value.sources ? { sources: value.sources } : {}),
          ...(value.issueSourceFellBack ? { issueSourceFellBack: true } : {})
        }
      ])
    }
    entries.sort(([, a], [, b]) => b.fetchedAt - a.fetchedAt)
    return Object.fromEntries(entries.slice(0, WORK_ITEMS_SWR_MAX_ENTRIES))
  } catch {
    return {}
  }
}

/** Persist bounded LRU per-repo work-item cache entries for next-session SWR paint; omits transient errors. */
export function savePersistedWorkItemsCache(
  cache: Record<string, CacheEntry<readonly GitHubWorkItem[]>>,
  now = Date.now()
): void {
  const storage = getStorage()
  if (!storage) {
    return
  }
  try {
    const candidates: [string, PersistedWorkItemEntry][] = []
    for (const [key, entry] of Object.entries(cache)) {
      if (!entry?.data || now - entry.fetchedAt >= WORK_ITEMS_SWR_TTL_MS) {
        continue
      }
      candidates.push([
        key,
        {
          data: entry.data,
          fetchedAt: entry.fetchedAt,
          ...(entry.sourceBinding ? { sourceBinding: entry.sourceBinding } : {}),
          ...(entry.sources ? { sources: entry.sources } : {}),
          ...(entry.issueSourceFellBack ? { issueSourceFellBack: true } : {})
        }
      ])
    }
    candidates.sort(([, a], [, b]) => b.fetchedAt - a.fetchedAt)
    const bounded = candidates.slice(0, WORK_ITEMS_SWR_MAX_ENTRIES)
    if (bounded.length === 0) {
      storage.removeItem(WORK_ITEMS_CACHE_STORAGE_KEY)
      return
    }
    while (bounded.length > 0) {
      const serialized = JSON.stringify(Object.fromEntries(bounded))
      if (serialized.length <= WORK_ITEMS_SWR_MAX_BYTES) {
        storage.setItem(WORK_ITEMS_CACHE_STORAGE_KEY, serialized)
        return
      }
      bounded.pop()
    }
    storage.removeItem(WORK_ITEMS_CACHE_STORAGE_KEY)
  } catch {
    // Live cache stays usable when storage is unavailable or full.
  }
}

function readSnapshotRecord(
  storage: Storage,
  now: number
): Record<string, PersistedWorkItemsSnapshot> {
  try {
    const raw = storage.getItem(WORK_ITEMS_SNAPSHOT_STORAGE_KEY)
    if (!raw) {
      return {}
    }
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) {
      return {}
    }
    const valid: Record<string, PersistedWorkItemsSnapshot> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (isPersistedSnapshot(value) && now - value.savedAt < WORK_ITEMS_SWR_TTL_MS) {
        valid[key] = value
      }
    }
    return valid
  } catch {
    return {}
  }
}

function writeSnapshotRecord(
  storage: Storage,
  record: Record<string, PersistedWorkItemsSnapshot>
): void {
  const entries = Object.entries(record)
    .sort(([, a], [, b]) => b.lastAccessedAt - a.lastAccessedAt)
    .slice(0, WORK_ITEMS_SNAPSHOT_MAX_ENTRIES)
  while (entries.length > 0) {
    const serialized = JSON.stringify(Object.fromEntries(entries))
    if (serialized.length <= WORK_ITEMS_SNAPSHOT_MAX_BYTES) {
      storage.setItem(WORK_ITEMS_SNAPSHOT_STORAGE_KEY, serialized)
      return
    }
    entries.pop()
  }
  storage.removeItem(WORK_ITEMS_SNAPSHOT_STORAGE_KEY)
}

/** Read a scope+query SWR snapshot for immediate first paint even when per-repo page limits changed. */
export function readWorkItemsSwrSnapshot(
  repoIds: readonly string[],
  query: string,
  now = Date.now()
): { items: GitHubWorkItem[]; savedAt: number } | null {
  const storage = getStorage()
  if (!storage || repoIds.length === 0) {
    return null
  }
  try {
    const record = readSnapshotRecord(storage, now)
    const key = workItemsSwrSnapshotKey(repoIds, query)
    const exact = record[key]
    if (!exact) {
      return null
    }
    const allowedRepoIds = new Set(repoIds)
    const items = exact.items.filter((item) => allowedRepoIds.has(item.repoId))
    record[key] = { ...exact, lastAccessedAt: now }
    writeSnapshotRecord(storage, record)
    return { items, savedAt: exact.savedAt }
  } catch {
    return null
  }
}

/** Persist the latest merged scope+query page snapshot with bounded LRU eviction. */
export function writeWorkItemsSwrSnapshot(
  repoIds: readonly string[],
  query: string,
  items: readonly GitHubWorkItem[],
  now = Date.now()
): void {
  const storage = getStorage()
  if (!storage || repoIds.length === 0) {
    return
  }
  try {
    const record = readSnapshotRecord(storage, now)
    const key = workItemsSwrSnapshotKey(repoIds, query)
    record[key] = { items: [...items], savedAt: now, lastAccessedAt: now }
    writeSnapshotRecord(storage, record)
  } catch {
    // Non-fatal: in-memory cache remains active.
  }
}
