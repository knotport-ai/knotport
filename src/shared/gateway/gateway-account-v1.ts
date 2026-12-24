import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { GatewayHeldEnvelopeSchema } from './gateway-network-v1'

export const GATEWAY_ACCOUNT_PHONE = '/v1/cloud/phone'
export const GATEWAY_ACCOUNT_HOST = '/v1/cloud/gateway'
export const GATEWAY_ACCOUNT_ROUTES = '/v1/cloud/account/gateway-routes'
export const HOST_BADGE_COUNT_ROUTE = '/v1/cloud/account/host-badge-count'
export const GATEWAY_LEASE_RENEW_MS = 15_000
export const GATEWAY_ACCOUNT_BATCH = 16

export type GatewayRouteReport = {
  hostId: string
  hostLabel: string
  route: { gatewayId: string; label: string; connected: boolean } | null
}

export const gatewayAccountId = () => z.uuid().refine((id) => id === id.toLowerCase())
export const gatewayAccountTime = () => z.number().int().nonnegative().safe()
const signingKey = () => z.string().regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/)
const route = () => z.string().regex(/^[A-Za-z0-9_.:~-]{1,128}$/)

export const GatewayAccountEnrollmentSchema = lazyZodSchema(() =>
  z
    .object({
      gatewayId: gatewayAccountId(),
      publicKey: signingKey(),
      displayLabel: z.string().min(1).max(160)
    })
    .strict()
)
export const GatewayAccountCredentialSchema = lazyZodSchema(() =>
  z.object({
    gatewayId: gatewayAccountId(),
    credential: z.string().regex(/^kpg_[A-Za-z0-9_-]{16,96}$/)
  })
)
export const GatewayAccountLeaseRequestSchema = lazyZodSchema(() =>
  z.object({ routeId: route() }).strict()
)
export const GatewayAccountLeaseSchema = lazyZodSchema(() =>
  z.object({
    gatewayId: gatewayAccountId(),
    lastSeenAt: gatewayAccountTime(),
    leaseUntil: gatewayAccountTime()
  })
)
export const GatewayAccountDirectorySchema = lazyZodSchema(() =>
  z
    .array(
      z.object({
        gatewayId: gatewayAccountId(),
        publicKey: signingKey(),
        displayLabel: z.string().min(1).max(160),
        reachable: z.boolean(),
        routeId: route().nullable(),
        lastSeenAt: gatewayAccountTime().nullable(),
        leaseUntil: gatewayAccountTime().nullable()
      })
    )
    .max(32)
)
export type GatewayAccountDirectory = z.infer<typeof GatewayAccountDirectorySchema>

export const GatewayAccountAlertDispositionSchema = lazyZodSchema(() =>
  z.enum(['recorded', 'duplicate', 'expired'])
)
export const GatewayAccountReachabilitySchema = lazyZodSchema(() =>
  z.object({
    gatewayId: gatewayAccountId(),
    reachable: z.boolean(),
    routeId: route().nullable(),
    lastSeenAt: gatewayAccountTime().nullable(),
    revoked: z.boolean()
  })
)

export const GatewayAccountOpaqueEnvelopeSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(1),
      clientOperationKey: gatewayAccountId(),
      dedupId: z.string().regex(/^[a-f0-9]{64}$/),
      expiresAt: gatewayAccountTime(),
      ciphertext: z
        .base64()
        .min(4)
        .max(768 * 1024)
    })
    .strict()
)
export const GatewayAccountRoutedEnvelopeSchema = lazyZodSchema(() =>
  GatewayAccountOpaqueEnvelopeSchema.extend({
    recipient: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('gateway'), id: gatewayAccountId() }).strict(),
      z.object({ kind: z.literal('device'), id: z.string().min(1).max(512) }).strict()
    ])
  })
)
export const GatewayAccountInboxSchema = lazyZodSchema(() =>
  z
    .array(
      z.object({
        envelopeId: gatewayAccountId(),
        envelope: z.union([GatewayHeldEnvelopeSchema, GatewayAccountOpaqueEnvelopeSchema])
      })
    )
    .max(GATEWAY_ACCOUNT_BATCH)
)
export const GatewayAccountQueueReceiptSchema = lazyZodSchema(() =>
  z.object({
    envelopeId: gatewayAccountId(),
    expiresAt: gatewayAccountTime(),
    held: z.boolean()
  })
)
export type GatewayAccountRoutedEnvelope = z.infer<typeof GatewayAccountRoutedEnvelopeSchema>
export type GatewayAccountOpaqueEnvelope = z.infer<typeof GatewayAccountOpaqueEnvelopeSchema>
export type GatewayAccountDelivery = z.infer<typeof GatewayAccountInboxSchema>[number]
