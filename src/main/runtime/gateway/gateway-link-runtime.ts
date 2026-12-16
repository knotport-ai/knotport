// Starts the gateway link for one runtime. A served (headless) gateway carries computers; the
// desktop app dials a cloud gateway. Both keep their state beside the gateway's other files.
import { join } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { GATEWAY_SCHEMA_VERSION } from '../../../shared/gateway/gateway-v1'
import { gatewayLinkBaseUrl, type GatewayLinkStatus } from '../../../shared/gateway/gateway-link-v1'
import { sanitizeDeviceLabel } from '../../../shared/remote-runtime/pairing/device-key-proof'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { GatewayLinkOrigin } from './gateway-link-origin'
import { GatewayLinkRelay } from './gateway-link-relay'
import { GatewayLinkStore } from './gateway-link-store'
import { setGatewayLinkUpgradeHandler } from './gateway-link-upgrade'
import { GatewayNetworkRefusal } from './gateway-network-error'

/** How long showing a pairing code waits for the internet route before going without it. */
const PAIRING_ROUTE_TIMEOUT_MS = 5_000

type LinkHost = {
  runtime: KnotportRuntimeService
  userDataPath: string
  standalone: boolean
  gatewayId: () => Promise<string>
  localEndpoint: () => string | null
  maxPayload: number
  changed: () => void
  /** Mints this gateway's own phone pairing code for an address; its device row is returned too. */
  mintPhoneOffer: (address: string) => Promise<{ code: string; deviceId: string } | null>
}

const offerParams = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION),
      address: z.string().min(1).max(512)
    })
    .strict()
)
const joinParams = lazyZodSchema(() =>
  z
    .object({ schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION), code: z.string().min(1).max(4096) })
    .strict()
)
const publicParams = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION),
      enabled: z.boolean(),
      address: z.string().min(1).max(512).optional()
    })
    .strict()
)
const leaveParams = lazyZodSchema(() =>
  z
    .object({ schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION), linkId: z.uuid().optional() })
    .strict()
)

const links = new WeakMap<KnotportRuntimeService, GatewayLinkRuntime>()

export function startGatewayLinkRuntime(host: LinkHost): void {
  if (links.has(host.runtime)) {
    return
  }
  const link = new GatewayLinkRuntime(host)
  links.set(host.runtime, link)
  link.start()
}

export function gatewayLinkRuntime(
  runtime: KnotportRuntimeService
): GatewayLinkRuntime | undefined {
  return links.get(runtime)
}

export function stopGatewayLinkRuntime(runtime: KnotportRuntimeService): void {
  const current = links.get(runtime)
  links.delete(runtime)
  current?.close()
}

const invalid = (): GatewayNetworkRefusal =>
  new GatewayNetworkRefusal('gateway_invalid_request', 'The gateway request is invalid.')

class GatewayLinkRuntime {
  private readonly relay: GatewayLinkRelay | undefined
  private readonly origin: GatewayLinkOrigin | undefined
  private readonly upgrade:
    | ((...args: Parameters<GatewayLinkRelay['handleUpgrade']>) => void)
    | undefined

  /** True on a served (headless) gateway, which is the cloud one. */
  readonly served: boolean

  constructor(host: LinkHost) {
    this.served = host.standalone
    const store = new GatewayLinkStore(
      join(host.userDataPath, 'gateway-shadow', 'gateway-link.json')
    )
    const descriptor = async (): Promise<{ gatewayId: string; displayLabel: string }> => ({
      gatewayId: await host.gatewayId(),
      displayLabel: sanitizeDeviceLabel(host.runtime.readMachineName(), 'Knotport gateway')
    })
    if (host.standalone) {
      const relay = new GatewayLinkRelay({
        store,
        descriptor,
        maxPayload: host.maxPayload,
        now: Date.now,
        phoneOffer: async (address) => {
          const offer = await host.mintPhoneOffer(address)
          if (!offer) {
            return null
          }
          return offer.code
        },
        publicLinks: process.env.KNOTPORT_GATEWAY_PUBLIC_LINKS === '1'
      })
      this.relay = relay
      this.upgrade = (request, socket, head) => relay.handleUpgrade(request, socket, head)
    } else {
      this.origin = new GatewayLinkOrigin({
        store,
        descriptor,
        localEndpoint: host.localEndpoint,
        maxPayload: host.maxPayload,
        now: Date.now,
        changed: host.changed,
        publicUrl: () => gatewayLinkBaseUrl(process.env.KNOTPORT_GATEWAY_PUBLIC_RELAY_URL ?? '')
      })
    }
  }

  start(): void {
    if (this.upgrade) {
      setGatewayLinkUpgradeHandler(this.upgrade)
    }
    void this.origin?.start().catch(() => {
      console.warn('[gateway-link] The link could not start.')
    })
  }

  close(): void {
    if (this.upgrade) {
      setGatewayLinkUpgradeHandler(undefined)
    }
    this.relay?.close()
    this.origin?.close()
  }

  /** What a pairing code minted on this computer adds so one scan covers both gateways. */
  async pairingExtras(): Promise<{ link?: string; cloud?: string }> {
    await this.origin?.ensureRoute(PAIRING_ROUTE_TIMEOUT_MS)
    const link = this.origin?.tunnelEndpoint()
    if (!this.origin || !link) {
      return {}
    }
    const cloud = await this.origin.phoneOffer()
    return { link, ...(cloud ? { cloud } : {}) }
  }

  /** Where a phone reaches this computer through the cloud gateway; undefined when not linked. */
  tunnelEndpoint(): string | undefined {
    return this.origin?.tunnelEndpoint()
  }

  async status(): Promise<GatewayLinkStatus> {
    return this.relay ? this.relay.status() : this.origin!.status()
  }

  async admin(method: string, params: unknown): Promise<unknown> {
    switch (method) {
      case 'gateway.admin.linkStatus':
        return this.status()
      case 'gateway.admin.linkOffer': {
        const input = offerParams.safeParse(params)
        if (!input.success) {
          throw invalid()
        }
        if (!this.relay) {
          throw new GatewayNetworkRefusal(
            'gateway_invalid_request',
            'Only a served gateway can carry other computers. Run this on the cloud gateway.'
          )
        }
        return this.relay.offer(input.data.address)
      }
      case 'gateway.admin.linkJoin': {
        const input = joinParams.safeParse(params)
        if (!input.success) {
          throw invalid()
        }
        if (!this.origin) {
          throw new GatewayNetworkRefusal(
            'gateway_invalid_request',
            'A served gateway carries computers; it does not link to another gateway. Run this on your computer.'
          )
        }
        return this.origin.join(input.data.code)
      }
      case 'gateway.admin.linkPublic': {
        const input = publicParams.safeParse(params)
        if (!input.success || !this.origin) {
          throw invalid()
        }
        const { enabled, address } = input.data
        const url = address === undefined ? undefined : gatewayLinkBaseUrl(address.trim())
        if (url === null) {
          throw new GatewayNetworkRefusal(
            'gateway_invalid_request',
            'That is not a gateway address. Use one like wss://gateway.example.com.'
          )
        }
        return this.origin.setPublic(enabled, url)
      }
      case 'gateway.admin.linkLeave': {
        const input = leaveParams.safeParse(params)
        if (!input.success) {
          throw invalid()
        }
        return this.relay ? this.relay.remove(input.data.linkId) : this.origin!.leave()
      }
    }
    throw invalid()
  }
}
