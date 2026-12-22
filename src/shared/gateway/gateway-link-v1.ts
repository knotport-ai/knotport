// The gateway link: a computer keeps one outbound connection to a cloud gateway, and a paired phone
// that cannot reach the computer directly opens its usual end-to-end encrypted session through it.
// The cloud gateway only carries opaque frames; it holds no key that opens them.
import { cloudGatewayPrivateHost } from './cloud-gateway-install'
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { GATEWAY_LINK_CODE_PREFIX } from './gateway-link-offer'

export { GATEWAY_LINK_CODE_PREFIX, GATEWAY_LINK_OFFER_LIFETIME_MS } from './gateway-link-offer'

export const GATEWAY_LINK_SCHEMA_VERSION = 1
export const GATEWAY_LINK_PATH = '/gateway-link/v1'
export const GATEWAY_LINK_ORIGIN_PATH = `${GATEWAY_LINK_PATH}/origin`
export const GATEWAY_LINK_TUNNEL_PATH = `${GATEWAY_LINK_PATH}/tunnel/`
export const GATEWAY_LINK_HELLO_TIMEOUT_MS = 10_000
export const GATEWAY_LINK_KEEPALIVE_MS = 25_000
export const GATEWAY_LINK_MAX_STREAMS = 16
export const GATEWAY_LINK_MAX_LINKS = 8
/** Computers a gateway carries for anyone when it is run as a public relay. */
export const GATEWAY_LINK_MAX_PUBLIC_LINKS = 200
/** A stream that buffers more than this toward a slow reader is closed instead of growing. */
export const GATEWAY_LINK_MAX_BUFFERED_BYTES = 8 * 1024 * 1024
/** Marks the computer's own loopback connection that stands in for a phone arriving over the link. */
export const GATEWAY_LINK_LOCAL_HEADER = 'x-knotport-gateway-link'

export const GATEWAY_LINK_ADMIN_METHODS = [
  'gateway.admin.linkOffer',
  'gateway.admin.linkJoin',
  'gateway.admin.linkStatus',
  'gateway.admin.linkLeave',
  'gateway.admin.linkSettle',
  'gateway.admin.linkUse',
  'gateway.admin.linkPublic'
] as const
export function isGatewayLinkAdminMethod(method: string): boolean {
  return GATEWAY_LINK_ADMIN_METHODS.some((candidate) => candidate === method)
}

const token = () => z.string().regex(/^[A-Za-z0-9_-]{32,128}$/)
const label = () => z.string().min(1).max(160)

export const GatewayLinkOfferSchema = lazyZodSchema(() =>
  z
    .object({
      v: z.literal(GATEWAY_LINK_SCHEMA_VERSION),
      /** Where the cloud gateway answers, `ws://` or `wss://`, without a path. */
      url: z.string().min(1).max(512),
      ticket: token(),
      gatewayId: z.uuid(),
      label: label(),
      expiresAt: z.number().int().positive().safe()
    })
    .strict()
)
export type GatewayLinkOffer = z.infer<typeof GatewayLinkOfferSchema>

export function encodeGatewayLinkOffer(offer: GatewayLinkOffer): string {
  return (
    GATEWAY_LINK_CODE_PREFIX +
    Buffer.from(JSON.stringify(GatewayLinkOfferSchema.parse(offer)), 'utf8').toString('base64url')
  )
}

export function decodeGatewayLinkOffer(code: string): GatewayLinkOffer | null {
  const trimmed = code.trim()
  if (!trimmed.startsWith(GATEWAY_LINK_CODE_PREFIX) || trimmed.length > 4096) {
    return null
  }
  try {
    const raw = Buffer.from(trimmed.slice(GATEWAY_LINK_CODE_PREFIX.length), 'base64url')
    const parsed = GatewayLinkOfferSchema.safeParse(JSON.parse(raw.toString('utf8')))
    const url = parsed.success && gatewayLinkBaseUrl(parsed.data.url)
    return parsed.success && url ? { ...parsed.data, url } : null
  } catch {
    return null
  }
}

/** The address without path, query or credentials; null unless it is a WebSocket address. */
export function gatewayLinkBaseUrl(value: string): string | null {
  let url: URL
  try {
    url = new URL(value.includes('://') ? value : `wss://${value}`)
  } catch {
    return null
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (
    (url.protocol !== 'wss:' &&
      !((local || cloudGatewayPrivateHost(url.hostname)) && url.protocol === 'ws:')) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    return null
  }
  return `${url.protocol}//${url.host}`
}

export const GatewayLinkHelloSchema = lazyZodSchema(() =>
  z.discriminatedUnion('type', [
    z
      .object({
        type: z.literal('enroll'),
        schemaVersion: z.literal(GATEWAY_LINK_SCHEMA_VERSION),
        ticket: token(),
        linkId: z.uuid(),
        secret: token(),
        gatewayId: z.uuid(),
        displayLabel: label()
      })
      .strict(),
    // A computer whose owner turned on internet access: no code, and no rights on the gateway.
    z
      .object({
        type: z.literal('open'),
        schemaVersion: z.literal(GATEWAY_LINK_SCHEMA_VERSION),
        linkId: z.uuid(),
        secret: token(),
        gatewayId: z.uuid(),
        displayLabel: label()
      })
      .strict(),
    z
      .object({
        type: z.literal('resume'),
        schemaVersion: z.literal(GATEWAY_LINK_SCHEMA_VERSION),
        linkId: z.uuid(),
        secret: token()
      })
      .strict()
  ])
)
export type GatewayLinkHello = z.infer<typeof GatewayLinkHelloSchema>

export const GatewayLinkControlSchema = lazyZodSchema(() =>
  z.discriminatedUnion('type', [
    z
      .object({
        type: z.literal('ready'),
        tunnelToken: token(),
        relayGatewayId: z.uuid(),
        relayLabel: label()
      })
      .strict(),
    z.object({ type: z.literal('refused'), reason: z.string().max(120) }).strict(),
    z.object({ type: z.literal('open'), stream: z.number().int().positive().safe() }).strict(),
    z.object({ type: z.literal('close'), stream: z.number().int().positive().safe() }).strict(),
    /** The computer asks the gateway for a phone pairing code of the gateway's own. */
    z
      .object({
        type: z.literal('phoneOffer'),
        id: z.number().int().positive().safe(),
        address: z.string().min(1).max(512)
      })
      .strict(),
    z
      .object({
        type: z.literal('phoneOffered'),
        id: z.number().int().positive().safe(),
        code: z.string().min(1).max(8192).nullable()
      })
      .strict(),
    /** The computer asks how many other devices rely on the gateway. */
    z.object({ type: z.literal('usageAsked'), id: z.number().int().positive().safe() }).strict(),
    z
      .object({
        type: z.literal('usage'),
        id: z.number().int().positive().safe(),
        computers: z.number().int().min(0).safe(),
        phones: z.number().int().min(0).safe().optional()
      })
      .strict(),
    /** The computer moved to another gateway but keeps this link, came back, or ends it for good. */
    z.object({ type: z.literal('release'), carry: z.boolean().optional() }).strict(),
    z.object({ type: z.literal('claim') }).strict(),
    z.object({ type: z.literal('leave') }).strict()
  ])
)
/** How long the computer waits for the gateway's phone pairing code before pairing without it. */
export const GATEWAY_LINK_PHONE_OFFER_TIMEOUT_MS = 6_000
export type GatewayLinkControl = z.infer<typeof GatewayLinkControlSchema>

export const GatewayLinkStatusSchema = lazyZodSchema(() =>
  z.discriminatedUnion('role', [
    z
      .object({
        role: z.literal('relay'),
        links: z.array(
          z
            .object({
              linkId: z.uuid(),
              gatewayId: z.uuid(),
              displayLabel: label(),
              connected: z.boolean(),
              phones: z.number().int().min(0),
              linkedAt: z.number().int().positive().safe()
            })
            .strict()
        ),
        upstream: z
          .object({ gatewayId: z.uuid(), label: label(), connected: z.boolean().optional() })
          .optional()
      })
      .strict(),
    z
      .object({
        role: z.literal('origin'),
        link: z
          .object({
            linkId: z.uuid(),
            url: z.string(),
            relayGatewayId: z.uuid(),
            relayLabel: label(),
            connected: z.boolean(),
            phones: z.number().int().min(0),
            linkedAt: z.number().int().positive().safe(),
            lastError: z.string().max(200).optional(),
            /** True when the gateway only carries this computer, at the address the owner entered. */
            open: z.boolean().optional()
          })
          .strict()
          .nullable(),
        /** The owner's switch for reaching this computer from the internet. */
        publicAccess: z.boolean().optional(),
        publicRelayConfigured: z.boolean().optional(),
        /** The gateway address the owner entered for it; no build has one of its own. */
        publicUrl: z.string().nullable().optional(),
        /** Cloud gateways this computer left and still has saved. */
        former: z
          .array(
            z
              .object({
                gatewayId: z.uuid(),
                label: label(),
                url: z.string(),
                /** `asking` until the owner has chosen to remove it or only disconnect. */
                state: z.enum(['asking', 'kept']),
                otherComputers: z.number().int().min(0).nullable(),
                otherPhones: z.number().int().min(0).optional()
              })
              .strict()
          )
          .optional()
      })
      .strict()
  ])
)
export type GatewayLinkStatus = z.infer<typeof GatewayLinkStatusSchema>
/** A cloud gateway this computer left and still has saved. */
export type FormerCloudGateway = NonNullable<
  Extract<GatewayLinkStatus, { role: 'origin' }>['former']
>[number]

export const GATEWAY_LINK_FAILURE_REASONS = [
  'invalid_code',
  'expired_code',
  'self_link',
  'wrong_gateway',
  'insecure_address',
  'address_required',
  'requires_code',
  'relay_full',
  'unknown_link',
  'not_saved',
  'unreachable'
] as const
export type GatewayLinkFailureReason = (typeof GATEWAY_LINK_FAILURE_REASONS)[number]

const TEXT = 1
const BINARY = 2

/** One phone frame inside the link: stream number, whether it was text, then the frame itself. */
export function encodeGatewayLinkFrame(stream: number, data: Buffer, text: boolean): Buffer {
  const head = Buffer.allocUnsafe(5)
  head.writeUInt32BE(stream, 0)
  head.writeUInt8(text ? TEXT : BINARY, 4)
  return Buffer.concat([head, data])
}

export function decodeGatewayLinkFrame(
  frame: Buffer
): { stream: number; text: boolean; data: Buffer } | null {
  if (frame.length < 5) {
    return null
  }
  const kind = frame.readUInt8(4)
  if (kind !== TEXT && kind !== BINARY) {
    return null
  }
  return { stream: frame.readUInt32BE(0), text: kind === TEXT, data: frame.subarray(5) }
}
