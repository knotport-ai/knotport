import { createStructuredAgentSessionOperationId } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { createHash } from 'node:crypto'

export function gatewayOperationId(
  gatewayId: string,
  principalId: string,
  clientOperationKey: string
): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([gatewayId, principalId, clientOperationKey]))
    .digest('hex')
  return [
    digest.slice(0, 8),
    digest.slice(8, 12),
    `4${digest.slice(13, 16)}`,
    `8${digest.slice(17, 20)}`,
    digest.slice(20, 32)
  ].join('-')
}

/** A chat takes a message only under an id of its own shape: the time it was admitted, then 32
 *  hex. Derived from the command alone, so a retry or a recovery after restart names the same send. */
export function gatewayChatMessageId(operationId: string, admittedAt: number | undefined): string {
  return createStructuredAgentSessionOperationId(() => operationId, admittedAt ?? Date.now())
}
