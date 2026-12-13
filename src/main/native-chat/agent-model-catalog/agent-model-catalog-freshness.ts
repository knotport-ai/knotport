import { CODEX_MODEL_CATALOG_REVALIDATE_MS } from '../../../shared/agent-session/options/model-catalog/codex-model-catalog-freshness'
import type { AgentModelCatalogEntry } from './agent-model-catalog-entry'

export function agentModelCatalogEntryIsStale(
  entry: AgentModelCatalogEntry,
  due: boolean,
  now: number
): boolean {
  return due || !entry.discovered || now >= (entry.seen?.relistAfter ?? Infinity)
}

export function agentModelCatalogProbeDue(
  entry: AgentModelCatalogEntry | undefined,
  now: number,
  due: boolean,
  partialAttemptAt: number | undefined
): boolean {
  return (
    (partialAttemptAt === undefined &&
      (!entry || agentModelCatalogEntryIsStale(entry, due, now))) ||
    (entry?.agent === 'codex' &&
      entry.discovered?.complete === true &&
      now - (partialAttemptAt ?? entry.revalidatedAt ?? entry.discovered.at) >=
        CODEX_MODEL_CATALOG_REVALIDATE_MS)
  )
}
