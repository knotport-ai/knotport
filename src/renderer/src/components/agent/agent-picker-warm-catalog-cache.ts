import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
import { withoutUnprovenNewLaunchDefault } from '../../../../shared/agent-session/options/model-catalog/host-model-catalog-snapshot-rules'
import { updateAgentPickerCatalog, type AgentPickerCatalogJob } from './agent-picker-catalog-jobs'

export const WARM_AGENT_PICKER_CATALOG_MAX_ENTRIES = 32
export const WARM_AGENT_PICKER_CATALOG_TTL_MS = 5 * 60 * 1000

export type WarmAgentPickerCatalogScope = {
  exact: string
  host?: string
  keepStale?: boolean
}

type WarmCatalogEntry = {
  catalog: AgentSessionModelCatalogResult
  storedAt: number
}

type ListedWarmCatalog = Exclude<AgentSessionModelCatalogResult, { origin: 'unknown' }>

export function isVerifiedCodexPickerCatalog(entry: AgentPickerEntry): boolean {
  return (
    entry.agent === 'codex' && entry.catalog.origin !== 'unknown' && entry.catalog.verified === true
  )
}

export function keepVerifiedCodexPickerCatalog(
  previous: AgentPickerEntry,
  next: AgentSessionModelCatalogResult
): boolean {
  return (
    isVerifiedCodexPickerCatalog(previous) &&
    !next.unavailable &&
    (next.origin === 'unknown' || next.listingInProgress === true || !next.verified)
  )
}

const warmCatalogs = new Map<string, WarmCatalogEntry>()

function isCacheableCatalog(catalog: AgentSessionModelCatalogResult): catalog is ListedWarmCatalog {
  return (
    catalog.origin !== 'unknown' &&
    !catalog.listingInProgress &&
    !catalog.waitExpired &&
    !catalog.unavailable
  )
}

function readKey(
  key: string,
  now: number,
  keepStale?: boolean
): AgentSessionModelCatalogResult | undefined {
  const entry = warmCatalogs.get(key)
  if (!entry) {
    return undefined
  }
  const age = now - entry.storedAt
  const verified = entry.catalog.origin !== 'unknown' && entry.catalog.verified === true
  if (age < 0 || (age >= WARM_AGENT_PICKER_CATALOG_TTL_MS && !(keepStale && verified))) {
    warmCatalogs.delete(key)
    return undefined
  }
  warmCatalogs.delete(key)
  warmCatalogs.set(key, entry)
  return entry.catalog
}

function writeKey(key: string, catalog: AgentSessionModelCatalogResult, now: number): void {
  warmCatalogs.delete(key)
  warmCatalogs.set(key, { catalog, storedAt: now })
  while (warmCatalogs.size > WARM_AGENT_PICKER_CATALOG_MAX_ENTRIES) {
    const oldest = warmCatalogs.keys().next().value
    if (oldest === undefined) {
      break
    }
    warmCatalogs.delete(oldest)
  }
}

export function readWarmAgentPickerCatalog(
  scope: WarmAgentPickerCatalogScope | undefined,
  now = Date.now()
): AgentSessionModelCatalogResult | undefined {
  if (!scope) {
    return undefined
  }
  return (
    readKey(scope.exact, now, scope.keepStale) ??
    (scope.host ? readKey(scope.host, now, scope.keepStale) : undefined)
  )
}

export function writeWarmAgentPickerCatalog(
  scope: WarmAgentPickerCatalogScope | undefined,
  catalog: AgentSessionModelCatalogResult,
  now = Date.now()
): void {
  if (!scope || !isCacheableCatalog(catalog)) {
    return
  }
  writeKey(scope.exact, catalog, now)
  if (scope.host && !catalog.modelsDifferByWorkspace) {
    writeKey(scope.host, withoutUnprovenNewLaunchDefault(catalog), now)
  }
}

export function evictWarmAgentPickerCatalog(scope: WarmAgentPickerCatalogScope | undefined): void {
  if (!scope) {
    return
  }
  warmCatalogs.delete(scope.exact)
  if (scope.host) {
    warmCatalogs.delete(scope.host)
  }
}

export function warmAgentPickerCatalogScopeFor(
  acquisitionKey: string,
  entry: AgentPickerEntry,
  cacheScope?: (entry: AgentPickerEntry) => WarmAgentPickerCatalogScope | undefined
): WarmAgentPickerCatalogScope | undefined {
  return cacheScope ? cacheScope(entry) : { exact: `${acquisitionKey}\u0000${entry.agent}` }
}

export function evictWarmAgentPickerCatalogJobs(
  jobs: readonly AgentPickerCatalogJob[],
  entries: readonly AgentPickerEntry[],
  scopeFor: (entry: AgentPickerEntry) => WarmAgentPickerCatalogScope | undefined,
  matches: (entry: AgentPickerEntry) => boolean
): void {
  for (const job of jobs) {
    const view = entries[job.index]
    if (matches(view)) {
      evictWarmAgentPickerCatalog(scopeFor(view))
    }
  }
}

export function hydrateAgentPickerEntriesFromWarmCache(
  entries: AgentPickerEntry[],
  scopeFor: (entry: AgentPickerEntry) => WarmAgentPickerCatalogScope | undefined,
  initialCatalog?: (entry: AgentPickerEntry) => AgentSessionModelCatalogResult | undefined
): AgentPickerEntry[] {
  let changed = false
  const next = entries.map((entry) => {
    if (!entry.surfaces.length || entry.catalogRead === 'unsupported') {
      return entry
    }
    const warm = readWarmAgentPickerCatalog(scopeFor(entry))
    if (warm) {
      changed = true
      return { ...entry, catalog: warm, catalogRead: 'settled' as const }
    }
    const seeded = initialCatalog?.(entry)
    if (seeded && seeded.origin !== 'unknown') {
      changed = true
      return { ...entry, catalog: seeded }
    }
    return entry
  })
  return changed ? next : entries
}

export function seedAgentPickerCatalogJobs(
  initial: AgentPickerEntry[],
  jobs: readonly AgentPickerCatalogJob[],
  scopeFor: (entry: AgentPickerEntry) => WarmAgentPickerCatalogScope | undefined,
  initialCatalog?: (entry: AgentPickerEntry) => AgentSessionModelCatalogResult | undefined
): { entries: AgentPickerEntry[]; queued: Set<number> } {
  let entries = initial
  const queued = new Set<number>()
  for (const [index, job] of jobs.entries()) {
    const entry = entries[job.index]
    const warm = readWarmAgentPickerCatalog(scopeFor(entry))
    if (warm) {
      entries = updateAgentPickerCatalog(entries, job, { catalog: warm, catalogRead: 'settled' })
    } else {
      const seeded = initialCatalog?.(entry)
      entries = updateAgentPickerCatalog(entries, job, {
        ...(seeded && seeded.origin !== 'unknown' ? { catalog: seeded } : {}),
        catalogRead: 'pending'
      })
      queued.add(index)
    }
  }
  return { entries, queued }
}

export function clearWarmAgentPickerCatalogCacheForTests(): void {
  warmCatalogs.clear()
}

export function warmAgentPickerCatalogCacheSizeForTests(): number {
  return warmCatalogs.size
}
