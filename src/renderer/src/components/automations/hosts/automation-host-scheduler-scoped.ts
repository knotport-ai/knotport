import type { AutomationListScopeSelector } from '../../../../../shared/automations/ownership/automation-list-scope'
import { filterValidatedAutomationListByScope } from '../../../../../shared/automations/ownership/automation-list-response'
import type { AutomationHostCache } from './automation-host-cache'
import type { AutomationHostRow } from './automation-host-cache-types'
import { toScopedAutomationHostRows } from './automation-host-cache-rows'
import type { AutomationHostRequestInstrumentation } from './automation-host-request-instrumentation'
import type { PlannedAutomationHostTarget } from './automation-host-scheduler-plan'
import type { ScopedAutomationList } from './automation-scoped-list-client'

export function scopeSelectorFor(
  target: Pick<PlannedAutomationHostTarget, 'ref' | 'owner'>
): AutomationListScopeSelector | null {
  const selector = target.ref.selector
  if (selector.kind === 'self' || selector.kind === 'orphan') {
    return { kind: selector.kind }
  }
  // Unregistered SSH scopes cannot be fenced; the authority's orphan scope supplies those records.
  return target.owner?.selector.kind === 'ssh'
    ? {
        kind: 'ssh',
        targetId: target.owner.selector.targetId,
        expectedTargetGeneration: target.owner.selector.targetGeneration
      }
    : null
}

/** Fetches one authority-wide scoped response and commits each requested host slice atomically. */
export async function executeScopedAuthorityGroup({
  targets,
  cache,
  instrument,
  stillCurrent,
  listAuthorityScoped,
  settleGroup,
  recordRetry
}: {
  targets: readonly PlannedAutomationHostTarget[]
  cache: AutomationHostCache
  instrument: AutomationHostRequestInstrumentation
  stillCurrent: (target: PlannedAutomationHostTarget) => boolean
  listAuthorityScoped: (
    authority: PlannedAutomationHostTarget['authority']
  ) => Promise<ScopedAutomationList>
  settleGroup: (
    live: readonly PlannedAutomationHostTarget[],
    stableKey: string | null,
    outcome: 'commit' | 'failure',
    apply: (target: PlannedAutomationHostTarget) => boolean
  ) => void
  recordRetry: (target: PlannedAutomationHostTarget, error: unknown) => boolean
}): Promise<void> {
  const live: { target: PlannedAutomationHostTarget; selector: AutomationListScopeSelector }[] = []
  for (const target of targets) {
    if (!stillCurrent(target)) {
      continue
    }
    const selector = scopeSelectorFor(target)
    if (!selector) {
      cache.abandonRequest(target.fence)
      continue
    }
    live.push({ target, selector })
  }
  if (live.length === 0) {
    return
  }
  const primary = live[0].target
  instrument.request(primary.fence, 'scoped')
  const startedAt = instrument.startedAt()
  try {
    const result = await listAuthorityScoped(primary.authority)
    instrument.response(primary.fence, null, startedAt, result.automations.length, result)
    const rowsByStableKey = new Map<string, readonly AutomationHostRow[]>()
    for (const { target, selector } of live) {
      const narrowed = filterValidatedAutomationListByScope(result, selector)
      const rows = toScopedAutomationHostRows(target.authority, {
        ...narrowed,
        invalidRows: result.invalidRows
      })
      rowsByStableKey.set(target.stableKey, rows)
      instrument.entryRows(target.stableKey, rows.length)
    }
    settleGroup(
      live.map((entry) => entry.target),
      null,
      'commit',
      (target) =>
        cache.commit(target.fence, {
          rows: rowsByStableKey.get(target.stableKey) ?? [],
          orphanCount: result.orphanCount
        })
    )
  } catch (error) {
    instrument.failed(primary.fence, null, startedAt)
    settleGroup(
      live.map((entry) => entry.target),
      null,
      'failure',
      (target) => recordRetry(target, error)
    )
  }
}
