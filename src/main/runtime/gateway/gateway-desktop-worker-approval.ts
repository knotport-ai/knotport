import { randomUUID } from 'node:crypto'
import { GATEWAY_SCHEMA_VERSION } from '../../../shared/gateway/gateway-v1'
import { ApprovalAnswerParams } from '../../../shared/rpc-contract/orchestration/orchestration-approval-answer-params'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type { RpcResponse } from '../rpc/core'
import { errorResponse, successResponse } from '../rpc/responses/rpc-response'
import { getGatewayCommandAuthority, getGatewayShadow } from './gateway-shadow-runtime'

export async function routeDesktopWorkerApproval(
  runtime: KnotportRuntimeService,
  raw: unknown,
  senderCurrent: () => boolean
): Promise<RpcResponse | undefined> {
  const reader = getGatewayShadow(runtime)
  const authority = getGatewayCommandAuthority(runtime)
  const parsed = ApprovalAnswerParams.safeParse(raw)
  if (!authority || !reader || !parsed.success || parsed.data.from !== undefined) {
    return undefined
  }
  const { dispatch, prompt, decision, reason } = parsed.data
  const id = 'desktop-ipc'
  const meta = { runtimeId: runtime.getRuntimeId() }
  const snapshot = await reader.snapshot().catch(() => undefined)
  const attentionId = `worker-approval:${dispatch}:${prompt}`
  const record = snapshot?.records.find(
    (entry) => entry.kind === 'attention' && entry.attention.id === attentionId
  )
  if (!snapshot || !record) {
    // Pre-admission only. The canonical endpoint continues serving a card the shadow has not seen.
    return undefined
  }
  const account = () => runtime.getConnectorCloud()?.signedInAccount() ?? null
  const owner = account()
  const actor = {
    accountId: owner ?? `local-owner:${snapshot.cursor.sourceGatewayId}`,
    deviceId: `desktop:${snapshot.cursor.sourceGatewayId}`
  }
  try {
    const receipt = await authority.submit(
      {
        schemaVersion: GATEWAY_SCHEMA_VERSION,
        clientOperationKey: randomUUID(),
        targetGatewayId: snapshot.cursor.sourceGatewayId,
        authorityEpoch: snapshot.authorityEpoch,
        expiresAt: Date.now() + 60_000,
        expectedRevision: record.revision,
        type: 'answerDecision',
        attentionId,
        answer: { kind: 'choice', choiceId: decision, reason }
      },
      {
        id: actor.accountId,
        actor,
        channel: 'desktop',
        isCurrentOwner: () =>
          senderCurrent() &&
          account() === owner &&
          getGatewayCommandAuthority(runtime) === authority
      }
    )
    if (receipt.status === 'applied') {
      return successResponse(id, meta, receipt.workerApproval)
    }
    if (receipt.status === 'conflict' || receipt.status === 'expired') {
      return errorResponse(
        id,
        meta,
        'approval_not_open',
        'This approval is no longer open.',
        receipt
      )
    }
    if (receipt.status === 'refused') {
      return errorResponse(
        id,
        meta,
        'approval_refused',
        'Knotport could not answer this approval.',
        receipt
      )
    }
    return errorResponse(
      id,
      meta,
      'operation_unknown',
      'Knotport could not confirm the answer.',
      receipt
    )
  } catch {
    // Admission may already have reached the worker. Let the existing approval subscription settle
    // the card without dispatching the same action through the compatibility path.
    return errorResponse(id, meta, 'operation_unknown', 'Knotport could not confirm the answer.')
  }
}
