import { parseRelayedWslHostEnvironmentId } from '../../../../../shared/remote-runtime/relay/relayed-wsl-host-id'
import { LOCAL_STREAM_REMOTE_ENVIRONMENT_ID } from '../../../../../shared/browser/browser-backend-mode'
import { AGENT_SESSION_MODEL_CATALOG_COMPLETION_RUNTIME_CAPABILITY } from '../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { AGENT_MODEL_CATALOG_REQUEST_TIMEOUT_MS } from '../../../../../shared/agent-session/options/model-catalog/agent-model-catalog-request-timeout'
import type { AgentSessionModelCatalogResult } from '../../../../../shared/agent-session/agent-session-wire'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callStructuredAgentSession } from './structured-agent-session-call'

export function targetCanWaitForModelCatalogCompletion(target: RuntimeClientTarget): boolean {
  return target.kind === 'local' || !parseRelayedWslHostEnvironmentId(target.environmentId)
}

export function callStructuredAgentModelCatalog(
  target: RuntimeClientTarget,
  params: Record<string, unknown>,
  signal: AbortSignal | undefined,
  beforeSend?: () => void
): Promise<AgentSessionModelCatalogResult> {
  const local =
    target.kind === 'local' || target.environmentId === LOCAL_STREAM_REMOTE_ENVIRONMENT_ID
  const candidate = targetCanWaitForModelCatalogCompletion(target)
  return callStructuredAgentSession(target, 'agentSession.modelCatalog', params, {
    beforeSend,
    ...(signal && (!local || typeof window.api.runtime.subscribe === 'function')
      ? {
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(AGENT_MODEL_CATALOG_REQUEST_TIMEOUT_MS)
          ]),
          abortableLocal: true,
          // Paired dispatch pins the same runtime whose status proved the additive parameter.
          paramsForStatus: (status) =>
            local ||
            (candidate &&
              status?.runtimeId &&
              status.capabilities?.includes(
                AGENT_SESSION_MODEL_CATALOG_COMPLETION_RUNTIME_CAPABILITY
              ))
              ? { ...params, waitForCompletion: true }
              : params
        }
      : {})
  })
}
