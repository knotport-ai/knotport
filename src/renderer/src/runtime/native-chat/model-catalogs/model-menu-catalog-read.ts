import type { AgentSessionModelCatalogResult } from '../../../../../shared/agent-session/agent-session-wire'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  callStructuredAgentModelCatalog,
  targetCanWaitForModelCatalogCompletion
} from '../requests/structured-agent-model-catalog-call'
import { structuredAgentSessionHostSupports } from '../host-capabilities/structured-agent-session-host-support'
import { AGENT_SESSION_MODEL_CATALOG_COMPLETION_RUNTIME_CAPABILITY } from '../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { modelMenuRequestContext, subscribeModelMenuInvalidation } from './model-menu-invalidation'

export type ModelMenuReadScope = {
  target: RuntimeClientTarget
  agent: string
  worktree?: string
}
type Request = {
  live: boolean
  transport: AbortController
  claims: Set<{ signal: AbortSignal }>
  completion: Promise<AgentSessionModelCatalogResult>
}
const pending = new Map<string, Request>()

/** Shares only identical outstanding transport, never completed rows or opposite phases. */
export async function readModelMenuCatalog(
  scope: ModelMenuReadScope,
  waited: boolean,
  signal: AbortSignal,
  relist = false
) {
  if (signal.aborted) {
    return undefined
  }
  const context = modelMenuRequestContext(scope.target)
  const key = JSON.stringify([scope.target, scope.agent, scope.worktree, context, waited, relist])
  let request = pending.get(key)
  if (!request) {
    const record: Request = {
      live: true,
      transport: new AbortController(),
      claims: new Set(),
      completion: Promise.resolve()
        .then(async () => {
          const beforeSend = () => {
            if (!record.live || ![...record.claims].some((claim) => !claim.signal.aborted)) {
              throw new Error('Model catalog request withdrawn')
            }
          }
          beforeSend()
          const completion =
            waited &&
            scope.agent === 'codex' &&
            targetCanWaitForModelCatalogCompletion(scope.target) &&
            (await structuredAgentSessionHostSupports(
              scope.target,
              AGENT_SESSION_MODEL_CATALOG_COMPLETION_RUNTIME_CAPABILITY
            ))
          beforeSend()
          return callStructuredAgentModelCatalog(
            scope.target,
            {
              agent: scope.agent,
              ...(scope.worktree ? { worktree: scope.worktree } : {}),
              ...(waited ? { waitForListing: true } : {}),
              ...(relist ? { relist: true } : {})
            },
            completion ? record.transport.signal : undefined,
            beforeSend
          )
        })
        .finally(() => {
          stop()
          if (pending.get(key) === record) {
            pending.delete(key)
          }
        })
    }
    request = record
    pending.set(key, record)
    const stop = subscribeModelMenuInvalidation(scope.target, () => {
      if (context === modelMenuRequestContext(scope.target)) {
        return
      }
      record.live = false
      record.transport.abort()
      if (pending.get(key) === record) {
        pending.delete(key)
      }
    })
  }
  const current = request
  const claim = { signal }
  current.claims.add(claim)
  const withdraw = () => {
    current.claims.delete(claim)
    if (!current.claims.size) {
      current.live = false
      current.transport.abort()
      if (pending.get(key) === current) {
        pending.delete(key)
      }
    }
  }
  signal.addEventListener('abort', withdraw, { once: true })
  try {
    const answer = await current.completion
    return current.live && !signal.aborted && context === modelMenuRequestContext(scope.target)
      ? answer
      : undefined
  } catch (error) {
    if (current.live && !signal.aborted) {
      throw error
    }
    return undefined
  } finally {
    signal.removeEventListener('abort', withdraw)
    withdraw()
  }
}
