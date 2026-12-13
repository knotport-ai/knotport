import type {
  AutomationRun,
  ReadonlyAutomationRun
} from '../../../shared/automations/history/automation-run'
import type { PersistedState } from '../../../shared/knotport-profiles/persisted-state-types'
import {
  compareAutomationRunsNewestFirst,
  paginateAutomationRuns
} from '../../../shared/automations/history/automation-run-cursor'
import { normalizeAutomationPrecheckResult } from './automation-context-migration'

type AutomationRunsIndex = {
  all: readonly ReadonlyAutomationRun[]
  byAutomationId: Map<string, readonly ReadonlyAutomationRun[]>
}

const EMPTY_RUNS: readonly ReadonlyAutomationRun[] = []
const automationRunsIndexCache = new WeakMap<readonly AutomationRun[], AutomationRunsIndex>()

function getAutomationRunsIndex(runs: readonly AutomationRun[] | undefined): AutomationRunsIndex {
  if (!runs || runs.length === 0) {
    return { all: EMPTY_RUNS, byAutomationId: new Map() }
  }
  const cached = automationRunsIndexCache.get(runs)
  if (cached) {
    return cached
  }
  const all = runs
    .map((run) => ({
      ...run,
      precheckResult: normalizeAutomationPrecheckResult(run.precheckResult)
    }))
    .sort(compareAutomationRunsNewestFirst)
  const byAutomationId = new Map<string, ReadonlyAutomationRun[]>()
  for (const run of all) {
    const bucket = byAutomationId.get(run.automationId)
    if (bucket) {
      bucket.push(run)
    } else {
      byAutomationId.set(run.automationId, [run])
    }
  }
  const index: AutomationRunsIndex = { all, byAutomationId }
  automationRunsIndexCache.set(runs, index)
  return index
}

export function listAutomationRuns(state: PersistedState, automationId?: string) {
  const index = getAutomationRunsIndex(state.automationRuns)
  return automationId ? (index.byAutomationId.get(automationId) ?? EMPTY_RUNS) : index.all
}

/** Each named automation's runs, newest first, from the cached per-automation index. */
export function listAutomationRunsByAutomation(
  state: PersistedState,
  automationIds: readonly string[]
) {
  const result = new Map<string, readonly ReadonlyAutomationRun[]>()
  if (automationIds.length === 0) {
    return result
  }
  const index = getAutomationRunsIndex(state.automationRuns)
  for (const id of automationIds) {
    const runs = index.byAutomationId.get(id)
    if (runs && runs.length > 0) {
      result.set(id, runs)
    }
  }
  return result
}

export function listAutomationRunsPage(
  state: PersistedState,
  automationId: string | undefined,
  limit = 100,
  cursor?: string
) {
  return paginateAutomationRuns(listAutomationRuns(state, automationId), limit, cursor)
}
