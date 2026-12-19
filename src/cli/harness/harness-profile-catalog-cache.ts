// The user-data copy of the harness profile catalog and its refresh. A copy older than its TTL is
// re-checked with its ETag; any failure (offline, an HTTP error, a malformed document) keeps serving
// the last good copy, or the bundled one, and says why.

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  BUNDLED_HARNESS_PROFILE_CATALOG,
  BUNDLED_HARNESS_PROFILE_SNAPSHOT,
  parseHarnessProfileCatalog,
  readHarnessProfileCatalog,
  type HarnessProfileCatalogDocument,
  type HarnessProfileCatalogSnapshot
} from '../../shared/harness/harness-profile-catalog'

export const HARNESS_PROFILE_CACHE_FILE = 'harness-profile-catalog.json'
/** Points refreshes at another feed; `off` stops refreshing. */
export const HARNESS_PROFILE_FEED_ENV = 'KNOTPORT_HARNESS_PROFILE_FEED_URL'
const FEED_MAX_CHARS = 1_000_000
const DEFAULT_REFRESH_TIMEOUT_MS = 2_500

type CacheRecord = {
  url: string
  /** When the content last changed. */
  fetchedAt: string
  /** When the feed last confirmed the content (a 200 or a 304). */
  checkedAt: string
  etag: string | null
  document: HarnessProfileCatalogDocument
}

export type HarnessCatalogRefreshOutcome =
  | 'updated'
  | 'not-modified'
  | 'cache-fresh'
  | 'disabled'
  | 'offline'
  | 'rejected'

export type HarnessCatalogLoad = {
  snapshot: HarnessProfileCatalogSnapshot
  refresh: { outcome: HarnessCatalogRefreshOutcome; url: string | null; error?: string }
}

export type HarnessCatalogLoadOptions = {
  cachePath: string
  /** Check the feed even when the cached copy is within its TTL. */
  force?: boolean
  fetch?: typeof fetch
  now?: () => number
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
}

export function harnessProfileCachePath(userDataPath: string): string {
  return join(userDataPath, HARNESS_PROFILE_CACHE_FILE)
}

const CacheRecordSchema = lazyZodSchema(() =>
  z.object({
    url: z.string(),
    fetchedAt: z.string(),
    checkedAt: z.string(),
    etag: z.string().nullable(),
    document: z.unknown()
  })
)

async function readCache(cachePath: string): Promise<CacheRecord | null> {
  try {
    const record = CacheRecordSchema.parse(JSON.parse(await readFile(cachePath, 'utf8')))
    return { ...record, document: readHarnessProfileCatalog(record.document) }
  } catch {
    // Missing, unreadable or malformed: the bundled copy serves until a refresh writes a good one.
    return null
  }
}

/** Best effort: a copy that cannot be saved still serves this resolution. */
async function writeCache(cachePath: string, record: CacheRecord): Promise<void> {
  const temporary = `${cachePath}.${process.pid}.tmp`
  try {
    await mkdir(dirname(cachePath), { recursive: true })
    await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 })
    await rename(temporary, cachePath)
  } catch {
    await rm(temporary, { force: true }).catch(() => undefined)
  }
}

function feedUrl(env: NodeJS.ProcessEnv, cached: CacheRecord | null): string | null {
  const configured = env[HARNESS_PROFILE_FEED_ENV]?.trim()
  if (configured === 'off') {
    return null
  }
  if (configured) {
    return configured
  }
  return (cached?.document ?? BUNDLED_HARNESS_PROFILE_CATALOG).refresh.url
}

function snapshotOf(record: CacheRecord | null, now: number): HarnessProfileCatalogSnapshot {
  if (!record) {
    return BUNDLED_HARNESS_PROFILE_SNAPSHOT
  }
  const age = now - Date.parse(record.checkedAt)
  const stale = !(age >= 0 && age < record.document.refresh.ttlSeconds * 1000)
  return {
    document: record.document,
    origin: 'user-cache',
    updatedAt: record.checkedAt,
    ...(stale ? { stale: true as const } : {})
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The catalog to resolve with, refreshed first when the cached copy is due (or `force`). */
export async function loadHarnessProfileCatalog(
  options: HarnessCatalogLoadOptions
): Promise<HarnessCatalogLoad> {
  const now = options.now ?? Date.now
  const cached = await readCache(options.cachePath)
  const url = feedUrl(options.env ?? process.env, cached)
  if (!url) {
    return { snapshot: snapshotOf(cached, now()), refresh: { outcome: 'disabled', url: null } }
  }
  const sameFeed = cached?.url === url
  if (sameFeed && !options.force && !snapshotOf(cached, now()).stale) {
    return { snapshot: snapshotOf(cached, now()), refresh: { outcome: 'cache-fresh', url } }
  }
  return refreshHarnessProfileCatalog({ ...options, now }, url, sameFeed ? cached : null, cached)
}

/** Checks the feed once and stores what it returns; never throws for a network or feed failure. */
export async function refreshHarnessProfileCatalog(
  options: HarnessCatalogLoadOptions & { now: () => number },
  url: string,
  conditional: CacheRecord | null,
  fallback: CacheRecord | null
): Promise<HarnessCatalogLoad> {
  const keep = (outcome: HarnessCatalogRefreshOutcome, error: string): HarnessCatalogLoad => ({
    snapshot: snapshotOf(fallback, options.now()),
    refresh: { outcome, url, error }
  })
  let response: Response
  try {
    response = await (options.fetch ?? fetch)(url, {
      headers: {
        accept: 'application/json, text/plain',
        ...(conditional?.etag ? { 'if-none-match': conditional.etag } : {})
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_REFRESH_TIMEOUT_MS)
    })
  } catch (error) {
    return keep('offline', errorMessage(error))
  }
  const checkedAt = new Date(options.now()).toISOString()
  try {
    if (response.status === 304 && conditional) {
      const record = { ...conditional, checkedAt }
      await writeCache(options.cachePath, record)
      return {
        snapshot: snapshotOf(record, options.now()),
        refresh: { outcome: 'not-modified', url }
      }
    }
    if (!response.ok) {
      return keep('offline', `The feed answered HTTP ${response.status}.`)
    }
    const text = await response.text()
    if (text.length > FEED_MAX_CHARS) {
      return keep('rejected', 'The feed document is larger than Knotport accepts.')
    }
    const record: CacheRecord = {
      url,
      fetchedAt: checkedAt,
      checkedAt,
      etag: response.headers.get('etag'),
      document: parseHarnessProfileCatalog(text)
    }
    await writeCache(options.cachePath, record)
    return { snapshot: snapshotOf(record, options.now()), refresh: { outcome: 'updated', url } }
  } catch (error) {
    return keep('rejected', errorMessage(error))
  }
}
