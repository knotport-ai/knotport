import { workerProviderFailover } from '../../../../providers/failover/worker-provider-failover-registry'
import { classifyProviderLimit } from '../../../../providers/failover/provider-limit-classification'
import type { StructuredAgentSessionRequestFailure } from '../../../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import type { OrchestrationDb } from '../../db/orchestration-db'
import type { DispatchContextRow } from '../../db/orchestration-records'
import type { ChatRequestError } from './chat-worker-error-words'
import {
  sendWorkerReport,
  stopReportId,
  type WorkerRequestError,
  type WorkerTurnStopReportDeps
} from './worker-turn-stop-report'

export type WorkerFailoverMove = NonNullable<WorkerRequestError['providerFailover']>

/** A usage limit or throttling moves the worker to another agent (or retries it after a backoff)
 *  instead of stopping it, unless every Dispatch it works is being stopped. `start`: a start still
 *  handing over its brief, which moves off a refusing agent (or fails and says so) itself. */
export async function failOverChatWorker(
  db: OrchestrationDb,
  targets: readonly { dispatch: DispatchContextRow }[],
  request: StructuredAgentSessionRequestFailure,
  error: ChatRequestError
): Promise<WorkerFailoverMove | 'start' | null> {
  const failover = workerProviderFailover()
  if (!failover || targets.every(({ dispatch }) => db.isWorkerStopRequested(dispatch.id))) {
    return null
  }
  if (targets.some(({ dispatch }) => db.getWorkerDispatch(dispatch.id)?.state === 'starting')) {
    const limit = classifyProviderLimit({
      failureKind: error.kind,
      text: error.text,
      detail: error.detail,
      status: error.status
    })
    return limit ? 'start' : null
  }
  const ids = targets.flatMap(({ dispatch }) =>
    !db.isWorkerStopRequested(dispatch.id) && db.getWorkerDispatch(dispatch.id) ? [dispatch.id] : []
  )
  if (!ids.length) {
    return null
  }
  const outcome = await failover(request, error, ids).catch(() => null)
  return outcome?.kind === 'switched'
    ? { from: outcome.from, to: outcome.to }
    : outcome?.kind === 'retrying'
      ? { from: outcome.agent, retryAt: outcome.retryAt }
      : null
}

/** Tells the coordinator its worker carries on: a notice, never a stop to act on or retry. */
export function reportChatWorkerFailover(
  db: OrchestrationDb,
  deps: WorkerTurnStopReportDeps,
  report: {
    dispatch: DispatchContextRow
    from: string
    request: StructuredAgentSessionRequestFailure
    moved: WorkerFailoverMove
    text: string
    detail?: string
    kind?: string
  }
): void {
  const { dispatch, request, moved, text, detail, kind } = report
  sendWorkerReport(
    db,
    { kind: 'local', dispatch },
    {
      from: report.from,
      reason: 'errored',
      lastOutput: undefined,
      requestError: {
        text,
        ...(detail ? { detail } : {}),
        ...(kind ? { kind } : {}),
        // Mailed as a status notice, as an automatic continue is.
        autoContinued: true,
        providerFailover: moved,
        facts: {
          sessionId: request.sessionId,
          agent: request.agent,
          turnOutcome: request.outcome,
          requestId: request.id,
          ...(kind ? { failureKind: kind } : {}),
          error: text,
          ...(detail ? { detail } : {}),
          providerFailover: {
            from: moved.from,
            ...(moved.to !== undefined ? { to: moved.to } : {}),
            ...(moved.retryAt !== undefined
              ? { retryAt: new Date(moved.retryAt).toISOString() }
              : {})
          }
        }
      }
    },
    stopReportId(dispatch.id, `provider-failover:${request.id}`),
    deps
  )
}
