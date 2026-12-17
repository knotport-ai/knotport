import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { gatewayAccountId, gatewayAccountTime } from './gateway-account-v1'
import { GatewayHeldEnvelopeSchema, GatewayRouteAdvertisementSchema } from './gateway-network-v1'

export const GATEWAY_ENROLLMENT_LIFETIME_MS = 10 * 60_000
export const GATEWAY_CLOUD_ROUTE_ROLE = 'forward-only-v1'
export const GATEWAY_CLOUD_ADMIN_METHODS = [
  'gateway.admin.accountRegister',
  'gateway.admin.cloudChallenge',
  'gateway.admin.cloudApprove',
  'gateway.admin.cloudActivate',
  'gateway.admin.cloudDisable',
  'gateway.admin.cloudRevoke',
  'gateway.admin.accountDirectory'
] as const
export function isGatewayCloudAdminMethod(method: string): boolean {
  return GATEWAY_CLOUD_ADMIN_METHODS.some((candidate) => candidate === method)
}
const signature = () => z.string().regex(/^[A-Za-z0-9+/]{85}[AQgw]==$/)

export const GatewayCloudDescriptorSchema = lazyZodSchema(() =>
  GatewayRouteAdvertisementSchema.extend({
    gatewayId: gatewayAccountId(),
    displayLabel: z.string().min(1).max(160)
  })
)
export type GatewayCloudDescriptor = z.infer<typeof GatewayCloudDescriptorSchema>

export const GatewayCloudChallengeSchema = lazyZodSchema(() =>
  z
    .object({
      descriptor: GatewayCloudDescriptorSchema,
      nonce: gatewayAccountId(),
      expiresAt: gatewayAccountTime(),
      signature: signature()
    })
    .strict()
)
export type GatewayCloudChallenge = z.infer<typeof GatewayCloudChallengeSchema>

export const GatewayCloudEnrollmentSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(1),
      gatewayId: gatewayAccountId(),
      ciphertext: z.base64().min(128).max(8192)
    })
    .strict()
)

export const GatewayPeerHeaderSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(1),
      sourceGatewayId: gatewayAccountId(),
      recipientGatewayId: gatewayAccountId(),
      linkId: gatewayAccountId(),
      operationId: gatewayAccountId(),
      expiresAt: gatewayAccountTime()
    })
    .strict()
)
export type GatewayPeerHeader = z.infer<typeof GatewayPeerHeaderSchema>

export const GatewayPeerBodySchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('command'),
        wire: z
          .string()
          .min(1)
          .max(768 * 1024 + 2048)
      })
      .strict(),
    z.object({ kind: z.literal('alert'), wire: z.string().min(1).max(4096) }).strict(),
    z.object({ kind: z.literal('revoke') }).strict()
  ])
)
export type GatewayPeerBody = z.infer<typeof GatewayPeerBodySchema>

export const GatewayForwardRequestSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(1),
      envelope: GatewayHeldEnvelopeSchema
    })
    .strict()
)

export const GatewayForwardReceiptSchema = lazyZodSchema(() =>
  z
    .object({
      status: z.enum(['pending', 'reconcile']),
      targetGatewayId: gatewayAccountId(),
      clientOperationKey: gatewayAccountId(),
      expiresAt: gatewayAccountTime()
    })
    .strict()
)
export type GatewayForwardReceipt = z.infer<typeof GatewayForwardReceiptSchema>

export const GatewayPeerPinSchema = lazyZodSchema(() =>
  z
    .object({
      linkId: gatewayAccountId(),
      peer: GatewayCloudDescriptorSchema,
      role: z.literal(GATEWAY_CLOUD_ROUTE_ROLE)
    })
    .strict()
)
export type GatewayPeerPin = z.infer<typeof GatewayPeerPinSchema>
