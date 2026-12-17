// Worker escalation runs below the whole runtime; the runtime installs failover here once built.
import type { StructuredAgentSessionRequestFailure } from '../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import type { ChatRequestError } from '../../runtime/orchestration/workers/turn-stops/chat-worker-error-words'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { SessionFailoverOutcome } from './session-provider-failover'

export type WorkerProviderFailover = (
  request: StructuredAgentSessionRequestFailure,
  error: ChatRequestError,
  dispatchIds: readonly string[]
) => Promise<SessionFailoverOutcome>

let installed: WorkerProviderFailover | undefined

export function installWorkerProviderFailover(runtime: KnotportRuntimeService): void {
  installed = (request, error, dispatchIds) =>
    import('./request-provider-failover').then(({ failOverWorkerRequest }) =>
      failOverWorkerRequest(runtime, request, error, dispatchIds)
    )
}

export function workerProviderFailover(): WorkerProviderFailover | undefined {
  return installed
}
