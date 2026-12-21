import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import type { MobilePairingConnectionMode } from './mobile-pairing-connection-mode'

export const PHONE_ROUTE_POLICIES = [
  'auto',
  'own-gateway',
  'knotport-cloud',
  'same-network'
] as const

export type PhoneRoutePolicy = (typeof PHONE_ROUTE_POLICIES)[number]

export const PhoneRoutePolicySchema = lazyZodSchema(() => z.enum(PHONE_ROUTE_POLICIES))

export const PhoneRouteConfigSchema = lazyZodSchema(() =>
  z.object({
    routePolicy: PhoneRoutePolicySchema,
    hasOwnGateway: z.boolean(),
    ownGatewayHost: z.string().min(1).max(256).nullable(),
    relayAvailable: z.boolean()
  })
)

export type PhoneRouteConfig = z.infer<typeof PhoneRouteConfigSchema>

export const PHONE_LIVE_TRANSPORTS = ['lan', 'tailscale', 'own-gateway', 'knotport-cloud'] as const
export type PhoneLiveTransport = (typeof PHONE_LIVE_TRANSPORTS)[number]

export function isPhoneRoutePolicy(value: unknown): value is PhoneRoutePolicy {
  return (
    value === 'auto' ||
    value === 'own-gateway' ||
    value === 'knotport-cloud' ||
    value === 'same-network'
  )
}

/** True when a paired phone may discover and connect through the computer's own linked cloud gateway. */
export function allowsOwnGateway(policy: PhoneRoutePolicy): boolean {
  return policy === 'auto' || policy === 'own-gateway'
}

/** True when a paired phone may provision and connect through Knotport's managed cloud relay. */
export function allowsManagedRelay(policy: PhoneRoutePolicy): boolean {
  return policy === 'auto' || policy === 'knotport-cloud'
}

/** Backwards-compatible mapping from the legacy 2-way connectionMode field to canonical PhoneRoutePolicy. */
export function routePolicyFromConnectionMode(
  mode: MobilePairingConnectionMode | null | undefined
): PhoneRoutePolicy {
  return mode === 'local-only' ? 'same-network' : 'auto'
}

/** Keeps the legacy 2-way connectionMode aligned with whether managed Relay is allowed. */
export function connectionModeForRoutePolicy(
  policy: PhoneRoutePolicy
): MobilePairingConnectionMode {
  return allowsManagedRelay(policy) ? 'automatic' : 'local-only'
}

/** Resolves the effective pairing route policy from saved settings and current host capabilities. */
export function resolvePhoneRoutePolicy(args: {
  savedPolicy?: PhoneRoutePolicy | null
  savedConnectionMode?: MobilePairingConnectionMode | null
  signedIn: boolean
  customGatewayService?: boolean
  hasOwnGateway?: boolean
}): PhoneRoutePolicy {
  const relayAuthorized = args.signedIn || args.customGatewayService === true
  const raw = isPhoneRoutePolicy(args.savedPolicy)
    ? args.savedPolicy
    : args.savedConnectionMode === 'local-only'
      ? 'same-network'
      : 'auto'
  if (raw === 'same-network') {
    return 'same-network'
  }
  if (raw === 'own-gateway') {
    return args.hasOwnGateway ? 'own-gateway' : relayAuthorized ? 'auto' : 'same-network'
  }
  if (raw === 'knotport-cloud') {
    return relayAuthorized ? 'knotport-cloud' : 'same-network'
  }
  return relayAuthorized || args.hasOwnGateway ? 'auto' : 'same-network'
}

/** Whether Desktop can mint a QR offer under this route policy without mislabeling an unsigned Relay code. */
export function canMintPhoneRoutePolicy(args: {
  routePolicy: PhoneRoutePolicy
  signedIn: boolean
  customGatewayService?: boolean
  hasOwnGateway?: boolean
}): boolean {
  const relayAuthorized = args.signedIn || args.customGatewayService === true
  if (args.routePolicy === 'same-network') {
    return true
  }
  if (args.routePolicy === 'own-gateway') {
    return args.hasOwnGateway === true
  }
  if (args.routePolicy === 'knotport-cloud') {
    return relayAuthorized
  }
  return relayAuthorized || args.hasOwnGateway === true
}

/** Extracts a concise hostname for display (e.g. "home-gw.ts.net") from a gateway URL or label. */
export function extractOwnGatewayHost(
  url: string | null | undefined,
  fallbackLabel?: string | null
): string | null {
  if (url) {
    try {
      const parsed = new URL(url)
      if (parsed.host) {
        return parsed.host
      }
    } catch {
      // Fall through to trimmed label.
    }
  }
  const label = fallbackLabel?.trim()
  return label ? label.slice(0, 256) : null
}
