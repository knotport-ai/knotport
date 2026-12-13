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
