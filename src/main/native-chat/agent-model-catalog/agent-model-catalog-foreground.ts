import { claimForegroundOwnerDiscovery } from '../../security/foreground-owner-discovery'
import { isDeepStrictEqual } from 'node:util'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import type { AgentSessionModelCatalogResult } from '../../../shared/agent-session/agent-session-wire'
import { agentModelCatalogResultFromEntry } from './agent-model-catalog-entry'
import { agentModelCatalogFingerprint } from './agent-model-catalog-fingerprint'
import { agentModelCatalogReadRecords } from './agent-model-catalog-read-scope'
import { resolveAgentModelCatalogScope } from './agent-model-catalog-scope'
import { scopedAgentModelCatalogLister } from './agent-model-catalog-scoped-lister'
import { AgentModelCatalogStore } from './agent-model-catalog-store'
import type { AgentModelCatalogAdmission } from './agent-model-catalog-admission'
import type {
  AgentModelCatalogReadParams,
  AgentModelCatalogServiceDeps
} from './agent-model-catalog-service-contract'

/** Foreground authority is never an argument to a shared refresh, binding or persisted store. */
export async function readForegroundOwnerModelCatalog(
  deps: AgentModelCatalogServiceDeps,
  admission: AgentModelCatalogAdmission,
  lifetime: AbortSignal,
  params: AgentModelCatalogReadParams
): Promise<AgentSessionModelCatalogResult> {
  const scope = params.foregroundDiscovery
  const unknown = { origin: 'unknown', foregroundOnly: true } as const
  if (
    !scope ||
    scope.purpose !== 'models' ||
    scope.sessionId !== params.sessionId ||
    scope.provider !== params.agent ||
    params.savedOnly ||
    params.waitForListing !== true ||
    params.relist !== true
  ) {
    return unknown
  }
  const records = agentModelCatalogReadRecords(deps, params)
  const record = records?.scoped
  const probe = deps.probes?.[params.agent]
  if (
    !record ||
    records?.savedOnly ||
    !probe ||
    !isDeepStrictEqual(scope.accountHome, record.accountHome) ||
    !claimForegroundOwnerDiscovery(scope, 'models')
  ) {
    return unknown
  }
  const revision = deps.store.retirementRevision(params.agent)
  const signal = AbortSignal.any([
    scope.signal,
    lifetime,
    deps.store.retirements.signal(params.agent)
  ])
  const current = () =>
    !signal.aborted && scope.current() && deps.store.retirementRevision(params.agent) === revision
  const operation = { current, signal, foregroundDiscovery: scope }
  const run = async (): Promise<AgentSessionModelCatalogResult> => {
    await scope.assertCurrent()
    if (!current()) {
      return unknown
    }
    // Use the account's normal launch compiler and capacity queue. Private rows and errors expire
    // with this call, so a background job can neither join the work nor read its observations.
    const store = new AgentModelCatalogStore()
    const account = agentModelCatalogFingerprint({
      agent: params.agent,
      accountHome: record.accountHome,
      wslDistro: null
    })
    const resolved = await resolveAgentModelCatalogScope(
      { ...deps, store },
      { agent: params.agent, workspacePath: scope.workspace, relistRequested: () => true },
      record,
      account,
      record.accountHome,
      current,
      operation
    )
    if (!resolved || !current()) {
      return unknown
    }
    const list = scopedAgentModelCatalogLister({
      signal,
      resolved: resolved.resolved,
      probe,
      probeHome: record.accountHome,
      workspacePath: resolved.cwd ?? scope.workspace
    })
    const entry = resolved.unavailable
      ? null
      : await store.refresh(
          resolved.fingerprint,
          params.agent,
          async (selectedModels, owner, publish) => {
            await scope.assertCurrent()
            const result = await list(
              selectedModels,
              {
                ...owner,
                foregroundDiscovery: scope,
                current: () => current() && owner.current?.() !== false
              },
              publish
            )
            await scope.assertCurrent()
            return result
          },
          { signal, lifetime: signal, admission: admission.forAccount(account) },
          params.selectedModel
        )
    await scope.assertCurrent()
    if (!current()) {
      return unknown
    }
    const unavailable = resolved.unavailable ?? store.failure(resolved.fingerprint)?.unavailable
    return entry
      ? { ...agentModelCatalogResultFromEntry(entry, false, false), foregroundOnly: true }
      : { ...unknown, ...(unavailable ? { unavailable } : {}) }
  }
  return waitForPromiseWithSignal(run(), signal).catch(() => unknown)
}
