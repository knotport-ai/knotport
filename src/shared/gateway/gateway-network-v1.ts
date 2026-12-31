import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { JournalCursor } from '../rpc-contract/structured-agent-session/structured-agent-session-identifiers'
import { PhoneRouteConfigSchema } from '../remote-runtime/pairing/phone-route-policy'
import {
  GATEWAY_SCHEMA_VERSION,
  GatewayCommandSchema,
  GatewayCursorSchema,
  GatewayCommandReceiptSchema,
  type GatewayEventFrame
} from './gateway-v1'

export const GATEWAY_MAX_HELD_AGE_MS = 24 * 60 * 60 * 1_000
export const GATEWAY_RECEIPT_MIN_RETENTION_MS = 7 * 24 * 60 * 60 * 1_000
export const GATEWAY_LEASE_MS = 45_000
export const GATEWAY_ALERT_FRESHNESS_MS = 15 * 60 * 1_000
export const GATEWAY_UNKNOWN_OUTCOME_COPY =
  "Couldn't confirm whether this ran. Check on <Mac name>."
export const GATEWAY_GENERIC_ALERT = 'A task needs your attention'
export const GATEWAY_QUEUE_FEATURE = 'gateway.held.v1'
export const GATEWAY_QUEUE_RETRY_REASON = 'gateway_unavailable'
export const GATEWAY_QUEUE_UNKNOWN_OUTCOME_REASON = 'gateway_outcome_unknown'

export const GATEWAY_PHONE_METHODS = [
  'gateway.probe',
  'gateway.snapshot',
  'gateway.events',
  'gateway.submit',
  'gateway.forward',
  'gateway.thread',
  'gateway.threads',
  'gateway.settleGateway'
] as const

export type GatewayPhoneMethod = (typeof GATEWAY_PHONE_METHODS)[number]
export function isGatewayPhoneMethod(method: string): method is GatewayPhoneMethod {
  return GATEWAY_PHONE_METHODS.some((candidate) => candidate === method)
}

const id = () => z.string().min(1).max(512)
const uuid = () => z.uuid().refine((value) => value === value.toLowerCase())
const time = () => z.number().int().nonnegative().safe()
const version = () => z.literal(GATEWAY_SCHEMA_VERSION)
const publicKey = () => z.string().regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/)
const signature = () => z.string().regex(/^[A-Za-z0-9+/]{85}[AQgw]==$/)
const heldHeader = () =>
  z
    .object({
      schemaVersion: version(),
      gatewayId: uuid(),
      deviceId: id(),
      grantId: uuid(),
      clientOperationKey: uuid(),
      submittedAt: time(),
      expiresAt: time(),
      dedupId: z.string().regex(/^[a-f0-9]{64}$/)
    })
    .strict()

// The account service can route, deduplicate, expire and delete this envelope using only its header.
export const GatewayHeldEnvelopeSchema = lazyZodSchema(() =>
  heldHeader().extend({
    ciphertext: z
      .base64()
      .min(144)
      .max(768 * 1024)
  })
)
export type GatewayHeldEnvelope = z.infer<typeof GatewayHeldEnvelopeSchema>

export const GatewayHeldBodySchema = lazyZodSchema(() =>
  heldHeader().extend({ command: GatewayCommandSchema })
)
export type GatewayHeldBody = z.infer<typeof GatewayHeldBodySchema>
export type GatewayHeldHeader = Omit<GatewayHeldEnvelope, 'ciphertext'>

export const GatewayGrantSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: version(),
      policy: z.literal('owner-phone-v1'),
      grantId: z.uuid(),
      gatewayId: id(),
      gatewayKey: publicKey(),
      phoneKey: publicKey(),
      ownerPrincipal: id(),
      credentialRevision: time(),
      firstSequence: time(),
      grantedAt: time()
    })
    .strict()
)
export type GatewayGrant = z.infer<typeof GatewayGrantSchema>

export const GatewayRouteAdvertisementSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: version(),
      gatewayId: id(),
      encryptionKey: publicKey(),
      alertSigningKey: publicKey()
    })
    .strict()
)
export type GatewayRouteAdvertisement = z.infer<typeof GatewayRouteAdvertisementSchema>

export const GatewayProbeSchema = lazyZodSchema(() =>
  z.object({
    schemaVersion: version(),
    gatewayId: id(),
    displayName: z.string().min(1).max(160),
    gatewayKind: z.enum(['mac', 'cloud']).optional(),
    forwardingGatewayId: uuid().optional(),
    /** This gateway's addresses on its own networks; absent while they are not known. */
    directEndpoints: z.array(z.string().min(1).max(256)).max(8).optional(),
    /** Where this gateway can also be reached through the cloud gateway it is linked to. */
    linkEndpoint: z.string().min(1).max(1024).optional(),
    /** The owner's cloud gateway this computer uses now; null when it uses none. */
    cloudGateway: z
      .object({
        gatewayId: uuid(),
        label: z.string().min(1).max(160),
        connected: z.boolean().optional()
      })
      .nullable()
      .optional(),
    /** Cloud gateways it left, and what the owner decided about each. */
    formerGateways: z
      .array(
        z.object({
          gatewayId: uuid(),
          label: z.string().min(1).max(160).optional(),
          state: z.enum(['asking', 'kept', 'removed'])
        })
      )
      .optional(),
    /** Per-phone route policy and available remote routes enforced by this computer. */
    routeConfig: PhoneRouteConfigSchema.optional(),
    /** The newest goal cards this gateway puts in a `gateway.thread` answer. A phone asks for them only
     *  when it reads this from a live connection, as an older gateway refuses the field. */
    goalCardsVersion: z.number().int().positive().safe().optional(),
    /** The newest `presentation` this gateway puts in a `gateway.thread` answer; asked for as goal
     *  cards are. A gateway that says so also takes `before`, for the pages above. */
    supportsTranscriptPresentation: z.number().int().positive().safe().optional(),
    authorityEpoch: z.number().int().positive().safe(),
    leaseExpiresAt: time(),
    grantId: z.uuid(),
    encryptionKey: publicKey(),
    alertSigningKey: publicKey()
  })
)
export type GatewayProbe = z.infer<typeof GatewayProbeSchema>
export type GatewayNetworkFrame =
  | GatewayEventFrame
  | { type: 'lease'; probe: GatewayProbe }
  | { type: 'end' }
export const GatewayNetworkReceiptSchema = lazyZodSchema(() =>
  GatewayCommandReceiptSchema.omit({
    deliverySessionId: true,
    admittedAt: true,
    workerApproval: true
  }).extend({
    guidance: z.string().max(240).optional()
  })
)

export const GatewayReadRequestSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: version()
    })
    .strict()
)
export const GatewaySettleRequestSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: version(),
      gatewayId: uuid(),
      choice: z.enum(['remove', 'keep'])
    })
    .strict()
)
/** One message of a thread carries at most this much text; the rest stays on the computer. */
export const GATEWAY_THREAD_TEXT_LIMIT = 12_000
export const GATEWAY_THREAD_MAX_ITEMS = 80
/** `goal_rollup` and `goal_plan` rows, in a thread only for a phone that asks for this version. */
export const GATEWAY_GOAL_CARDS_VERSION = 1
/** A goal card's fields go to a phone whole or not at all: a plan is confirmed as it stands, so past
 *  this many characters of JSON only its text is sent. The longest a host writes is far below it. */
export const GATEWAY_GOAL_CARD_LIMIT = 128_000
/** `presentation`: the chat's rows in the order they are drawn, only for a phone that asks for it. */
export const GATEWAY_PRESENTATION_VERSION = 1
/** A presentation past either is not sent, and the phone draws `messages` as it did before. */
export const GATEWAY_PRESENTATION_MAX_ROWS = 400
export const GATEWAY_PRESENTATION_LIMIT = 256_000
/** Where the page above continues. `revision` tells whether any of the chat was taken back since, which
 *  its epoch and sequence can't: the chat then reads anew from its newest page. */
export const GatewayHistoryCursorSchema = lazyZodSchema(() =>
  JournalCursor.extend({ revision: z.number().int().nonnegative() })
)
export type GatewayHistoryCursor = z.infer<typeof GatewayHistoryCursorSchema>
export const GatewayThreadRequestSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: version(),
      conversationId: z.string().min(1).max(512),
      limit: z.number().int().positive().max(GATEWAY_THREAD_MAX_ITEMS).optional(),
      goalCardsVersion: z.literal(GATEWAY_GOAL_CARDS_VERSION).optional(),
      presentationVersion: z.literal(GATEWAY_PRESENTATION_VERSION).optional(),
      /** The page above this one, from its `oldestHistoryCursor`. */
      before: GatewayHistoryCursorSchema.optional()
    })
    .strict()
    .refine(({ before, presentationVersion }) => !before || presentationVersion !== undefined)
)
export type GatewayThreadRequest = z.infer<typeof GatewayThreadRequestSchema>
export const GATEWAY_THREADS_MAX_PAGE = 30
export const GatewayThreadsRequestSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: version(),
      botId: z.string().min(1).max(512).optional(),
      since: z.number().int().nonnegative().optional(),
      before: z
        .object({ at: z.number().int().nonnegative(), id: z.string().min(1).max(1024) })
        .strict()
        .optional(),
      limit: z.number().int().positive().max(GATEWAY_THREADS_MAX_PAGE).optional()
    })
    .strict()
)
export const GatewayEventsRequestSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: version(),
      after: GatewayCursorSchema
    })
    .strict()
)
export const GatewaySubmitRequestSchema = lazyZodSchema(() =>
  z.discriminatedUnion('delivery', [
    z
      .object({
        schemaVersion: version(),
        delivery: z.literal('live'),
        command: GatewayCommandSchema
      })
      .strict(),
    z
      .object({
        schemaVersion: version(),
        delivery: z.literal('held'),
        envelope: GatewayHeldEnvelopeSchema
      })
      .strict()
  ])
)

export const GatewayAlertIntentSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: version(),
      installationId: uuid(),
      eventId: uuid(),
      alertClass: z.enum(['decision', 'completed', 'failed']),
      freshUntil: time(),
      collapseId: uuid()
    })
    .strict()
    .refine((value) => value.collapseId === value.eventId)
)
export type GatewayAlertIntent = z.infer<typeof GatewayAlertIntentSchema>

export const GatewaySignedAlertSchema = lazyZodSchema(() =>
  z
    .object({
      intent: GatewayAlertIntentSchema,
      signingKey: publicKey(),
      signature: signature()
    })
    .strict()
)
export type GatewaySignedAlert = z.infer<typeof GatewaySignedAlertSchema>
