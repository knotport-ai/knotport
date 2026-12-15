import { mutationQueryCommand } from '../recovery/mutation-query-command'
import type { OrchestrationMutationRequestShowResult } from '../../../shared/orchestration/orchestration-mutation-request'
import { isOrchestrationRetryRequestId } from '../../../shared/orchestration/orchestration-retry-request-id'
import type { RuntimeRpcSuccess } from '../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { RuntimeClient } from '../../runtime/client'
import { hasNoEffects, isRequestUnsent } from '../../runtime/connection/client-error-recovery'
import { RuntimeClientError, RuntimeRpcFailureError } from '../../runtime/connection/types'
import { renderCommand } from '../recovery/orchestration-mutation-recovery'
import type { WorkerStartAgentReceipt } from './worker-start-agent-view'

export type StartCheck =
  | { kind: 'skip' }
  | { kind: 'recovered'; response: RuntimeRpcSuccess<WorkerStartAgentReceipt> }
  | { kind: 'unconfirmed'; error: RuntimeClientError }

type CheckClient = Pick<RuntimeClient, 'call' | 'environmentSelector' | 'isRemote'>
type Flags = ReadonlyMap<string, string | boolean>
type Observation = {
  receiptState: 'absent' | 'pending' | 'completed' | 'unknown'
  lookupCode?: 'mismatch' | 'invalid_receipt' | 'lookup_failed' | 'unsupported' | 'unknown_route'
  dispatchId?: string
  launchState?: string
}

function nonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isWorkerStartReceipt(value: unknown): value is WorkerStartAgentReceipt {
  return (
    value !== null &&
    typeof value === 'object' &&
    'dispatchId' in value &&
    nonBlank(value.dispatchId) &&
    'taskId' in value &&
    nonBlank(value.taskId) &&
    'state' in value &&
    typeof value.state === 'string' &&
    ['ready', 'starting', 'failed', 'outcome_unknown'].includes(value.state) &&
    (!('effects' in value) || value.effects == null || Array.isArray(value.effects)) &&
    (!('residualResources' in value) ||
      value.residualResources == null ||
      Array.isArray(value.residualResources)) &&
    (!('nextCommands' in value) ||
      value.nextCommands === undefined ||
      (Array.isArray(value.nextCommands) && value.nextCommands.every(nonBlank)))
  )
}

function acceptedDispatchId(receipt: unknown): string | undefined {
  if (!receipt || typeof receipt !== 'object' || !('accepted' in receipt)) {
    return undefined
  }
  const accepted = receipt.accepted
  return accepted &&
    typeof accepted === 'object' &&
    'dispatchId' in accepted &&
    nonBlank(accepted.dispatchId)
    ? accepted.dispatchId
    : undefined
}

/** The request record proves what happened under a key, not that a retry supplied identical input. */
export async function reconcileWorkerStartTimeout(
  client: CheckClient,
  error: unknown,
  flags: Flags
): Promise<StartCheck> {
  if (
    !(error instanceof RuntimeClientError) ||
    error.code !== 'runtime_timeout' ||
    isRequestUnsent(error) ||
    hasNoEffects(error.data)
  ) {
    return { kind: 'skip' }
  }
  const data = error.data
  if (
    !data ||
    typeof data !== 'object' ||
    !('orchestrationRequestId' in data) ||
    !isOrchestrationRetryRequestId(data.orchestrationRequestId)
  ) {
    return { kind: 'skip' }
  }
  const request = data.orchestrationRequestId
  const server = 'server' in data ? data.server : flags.get('on')
  const on = nonBlank(server) ? server : undefined
  const unresolved = (observation: Observation): StartCheck =>
    unconfirmedStart(client, error, flags, request, on, observation)
  if ((server !== undefined && !on) || (flags.has('on') && flags.get('on') !== on)) {
    return unresolved({ receiptState: 'unknown', lookupCode: 'unknown_route' })
  }
  if (flags.has('retry-request') && flags.get('retry-request') !== request) {
    return unresolved({ receiptState: 'unknown', lookupCode: 'mismatch' })
  }
  let response: RuntimeRpcSuccess<OrchestrationMutationRequestShowResult>
  try {
    response = await client.call<OrchestrationMutationRequestShowResult>(
      'orchestration.requestShow',
      { request, ...(on ? { on } : {}) },
      { timeoutMs: 5_000 }
    )
  } catch (lookup) {
    return unresolved({
      receiptState: 'unknown',
      lookupCode:
        lookup instanceof RuntimeClientError && lookup.code === 'method_not_found'
          ? 'unsupported'
          : 'lookup_failed'
    })
  }
  const record = response?.result
  if (
    record?.requestId !== request ||
    (record.method !== 'orchestration.workerStart' &&
      !(record.state === 'absent' && record.method === undefined))
  ) {
    return unresolved({ receiptState: 'unknown', lookupCode: 'mismatch' })
  }
  if (record.state === 'absent') {
    return unresolved({ receiptState: 'absent' })
  }
  if (record.state === 'pending') {
    return unresolved({ receiptState: 'pending', dispatchId: acceptedDispatchId(record.receipt) })
  }
  if (record.state !== 'completed' || !isWorkerStartReceipt(record.receipt)) {
    return unresolved({ receiptState: 'unknown', lookupCode: 'invalid_receipt' })
  }
  const receipt = record.receipt
  if (flags.has('retry-request')) {
    return unresolved({
      receiptState: 'completed',
      dispatchId: receipt.dispatchId,
      launchState: receipt.state
    })
  }
  return { kind: 'recovered', response: { ...response, result: receipt } }
}

function unconfirmedStart(
  client: CheckClient,
  error: RuntimeClientError,
  flags: Flags,
  requestId: string,
  server: string | undefined,
  observation: Observation
): StartCheck {
  const { receiptState, dispatchId, lookupCode, launchState } = observation
  const pending = receiptState === 'pending'
  const reason = pending
    ? `Knotport accepted ${dispatchId ? `worker ${dispatchId}` : 'the request'}. Its launch is still unconfirmed.`
    : receiptState === 'completed'
      ? `The original request recorded worker ${dispatchId} as ${launchState}. The retry's input is unverified.`
      : receiptState === 'absent'
        ? 'No receipt was found. It may have expired. Check the original host, Run, item and worker list.'
        : `The launch receipt could not be verified (${lookupCode}).`
  const queryCommand =
    flags.has('pairing-code') ||
    (client.isRemote && !client.environmentSelector) ||
    lookupCode === 'unknown_route' ||
    lookupCode === 'mismatch' ||
    lookupCode === 'unsupported'
      ? undefined
      : mutationQueryCommand({
          requestId,
          server,
          flags,
          environment: client.environmentSelector,
          dispatchId: server ? undefined : dispatchId
        })
  const step = queryCommand
    ? `Inspect with ${renderCommand(queryCommand)}. Do not start the task again.`
    : 'Inspect the original Run and workers on the same host and pairing. Do not start the task again.'
  const message = `Worker start timed out (request ${requestId}). ${reason} ${step}`
  const data = error.data && typeof error.data === 'object' ? { ...error.data } : {}
  // Replace generic mutation guidance, which may include the original brief and a retry command.
  if ('originalCommand' in data) {
    delete data.originalCommand
  }
  const recoveredData = {
    ...data,
    ...(dispatchId ? { dispatchId } : {}),
    recovery: {
      ...observation,
      orchestrationRequestId: requestId,
      disposition: pending ? 'in_progress' : 'outcome_unknown',
      workerDeathInferred: false,
      recoveryBlocked: true,
      ...(queryCommand ? { queryCommand } : {})
    },
    nextSteps: [step]
  }
  return {
    kind: 'unconfirmed',
    error:
      error instanceof RuntimeRpcFailureError
        ? new RuntimeRpcFailureError({
            ...error.response,
            error: { ...error.response.error, message, data: recoveredData }
          })
        : new RuntimeClientError(error.code, message, recoveredData)
  }
}
