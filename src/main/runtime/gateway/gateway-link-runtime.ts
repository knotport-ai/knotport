// Starts the gateway link for one runtime. A served (headless) gateway carries computers; the
// desktop app dials a cloud gateway. Both keep their state beside the gateway's other files.
import { join } from 'node:path'
import { z } from 'zod'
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
import { GatewayRoutePublisher } from './gateway-route-publisher'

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
  connectedPhones: () => number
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
    .object({
      schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION),
      code: z.string().min(1).max(4096),
      activate: z.boolean().optional()
    })
    .strict()
)
const publicParams = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION),
      enabled: z.boolean(),
      address: z.string().min(1).max(512).optional(),
      /** Forgets the saved address; only with `enabled: false`. */
      clear: z.literal(true).optional(),
      /** Uses the saved address in place of a linked gateway; only with `enabled: true`. */
      replace: z.literal(true).optional()
    })
    .strict()
    .refine(
      ({ enabled, address, clear, replace }) =>
        (!clear || (!enabled && address === undefined && !replace)) &&
        (!replace || (enabled && address === undefined))
    )
)
const leaveParams = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION),
      linkId: z.uuid().optional(),
      upstream: z.boolean().optional()
    })
    .strict()
)

const gatewayParams = lazyZodSchema(() =>
  z.object({ schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION), gatewayId: z.uuid() }).strict()
)
const settleParams = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION),
      gatewayId: z.uuid(),
      choice: z.enum(['remove', 'keep'])
    })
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
  private readonly origin: GatewayLinkOrigin
  private readonly publisher: GatewayRoutePublisher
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
        connectedPhones: host.connectedPhones,
        publicLinks: process.env.KNOTPORT_GATEWAY_PUBLIC_LINKS === '1'
      })
      this.relay = relay
      this.upgrade = (request, socket, head) => relay.handleUpgrade(request, socket, head)
    }
    this.origin = new GatewayLinkOrigin({
      store,
      descriptor,
      localEndpoint: host.localEndpoint,
      maxPayload: host.maxPayload,
      now: Date.now,
      publicUrl: () => gatewayLinkBaseUrl(process.env.KNOTPORT_GATEWAY_PUBLIC_RELAY_URL ?? ''),
      changed: () => {
        host.changed()
        this.publisher.changed()
      }
    })
    this.publisher = new GatewayRoutePublisher(host.userDataPath, async () => {
      const { gatewayId, displayLabel } = await descriptor()
      const cloud = this.origin.forPhones().cloudGateway
      return {
        hostId: gatewayId,
        hostLabel: displayLabel,
        route: cloud ? { ...cloud, connected: cloud.connected === true } : null
      }
    })
  }

  start(): void {
    if (this.upgrade) {
      setGatewayLinkUpgradeHandler(this.upgrade)
    }
    void this.origin.start().then(
      () => this.publisher.start(),
      (error: unknown) => {
        console.warn(
          '[gateway-link] The link could not start.',
          error instanceof Error ? error.name : undefined
        )
      }
    )
  }

  close(): void {
    if (this.upgrade) {
      setGatewayLinkUpgradeHandler(undefined)
    }
    this.relay?.close()
    this.origin.close()
    this.publisher.close()
  }

  /** The alternate route in a pairing code for this host. */
  async pairingExtras(): Promise<{ link?: string }> {
    await this.origin.ensureRoute(PAIRING_ROUTE_TIMEOUT_MS)
    return { link: this.origin.tunnelEndpoint() }
  }

  /** Where a phone reaches this computer through the cloud gateway; undefined when not linked. */
  tunnelEndpoint(): string | undefined {
    return this.origin.tunnelEndpoint()
  }

  forPhones(): ReturnType<GatewayLinkOrigin['forPhones']> {
    return this.origin.forPhones()
  }

  async settle(
    gatewayId: string,
    choice: 'remove' | 'keep',
    admit?: () => boolean
  ): Promise<GatewayLinkStatus> {
    return this.origin.settle(gatewayId, choice, { admit })
  }

  async status(): Promise<GatewayLinkStatus> {
    const origin = this.origin.status()
    if (!this.relay) {
      return origin
    }
    const relay = await this.relay.status()
    const upstream = this.origin.forPhones().cloudGateway
    return upstream && relay.role === 'relay' ? { ...relay, upstream } : relay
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
        return this.origin.join(input.data.code, input.data.activate)
      }
      case 'gateway.admin.linkPublic': {
        const input = publicParams.safeParse(params)
        if (!input.success) {
          throw invalid()
        }
        const { enabled, address, clear, replace } = input.data
        if (clear) {
          return this.origin.clearPublic()
        }
        if (replace) {
          return this.origin.usePublic()
        }
        const url = address === undefined ? undefined : gatewayLinkBaseUrl(address.trim())
        if (url === null) {
          throw new GatewayNetworkRefusal(
            'gateway_invalid_request',
            'That is not a gateway address. Use one like wss://gateway.example.com.',
            { reason: 'insecure_address' }
          )
        }
        return this.origin.setPublic(enabled, url)
      }
      case 'gateway.admin.linkLeave': {
        const input = leaveParams.safeParse(params)
        if (!input.success || (input.data.upstream && input.data.linkId)) {
          throw invalid()
        }
        return this.relay && !input.data.upstream
          ? this.relay.remove(input.data.linkId)
          : this.origin.leave()
      }
      case 'gateway.admin.linkSettle': {
        const input = settleParams.safeParse(params)
        if (!input.success) {
          throw invalid()
        }
        return this.origin.settle(input.data.gatewayId, input.data.choice, { includeCurrent: true })
      }
      case 'gateway.admin.linkUse': {
        const input = gatewayParams.safeParse(params)
        if (!input.success) {
          throw invalid()
        }
        return this.origin.use(input.data.gatewayId)
      }
    }
    throw invalid()
  }
}
