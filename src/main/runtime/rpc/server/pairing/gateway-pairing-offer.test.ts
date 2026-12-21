import { expect, it, vi } from 'vitest'
import {
  encodePairingOffer,
  parsePairingCode
} from '../../../../../shared/remote-runtime/pairing/pairing'
import { requestMobilePairingOffer, type PairingOfferServer } from './pairing-offer-requests'

function makeOfferUrl(withRelay = false) {
  const endpoint = 'ws://localhost:7768'
  return encodePairingOffer({
    v: 2,
    endpoint,
    deviceToken: 'fixture',
    publicKeyB64: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    scope: 'mobile',
    ...(withRelay
      ? {
          relay: {
            v: 1,
            directorUrl: 'https://relay.example.com',
            cellUrl: 'https://cell.example.com',
            assignmentEpoch: 1,
            relayHostId: 'ABCDEFGHIJKLMNOP',
            inviteToken: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
            inviteExpiresAt: Date.now() + 60_000,
            e2eeFraming: 2
          }
        }
      : {})
  })
}

it('keeps QR links unchanged unless gatewayRoutes is requested, and strictly enforces all 4 route policies', async () => {
  const endpoint = 'ws://localhost:7768'
  const gatewayLinkPairing = vi.fn(async () => ({
    link: 'wss://home-gw.ts.net/gateway/link/tunnel/tok'
  }))
  const calls: Parameters<PairingOfferServer['createMobilePairingOffer']>[0][] = []
  const server: PairingOfferServer = {
    getNetworkExposureBindHost: vi.fn(),
    ensureNetworkExposure: vi.fn(),
    createPairingOffer: vi.fn(),
    getBoundWebSocketHost: vi.fn(),
    getWebSocketEndpoint: vi.fn(() => null),
    gatewayLinkPairing,
    createMobilePairingOffer: async (args) => {
      calls.push(args)
      const withRelay = args.connectionMode !== 'local-only'
      return {
        available: true,
        pairingUrl: makeOfferUrl(withRelay),
        endpoint,
        deviceId: 'phone',
        webClientUrl: null,
        offerExpiresAt: null,
        connectionMode: withRelay ? 'automatic' : 'local-only',
        routePolicy: args.routePolicy
      }
    }
  }

  // Legacy caller without gatewayRoutes does not fetch gatewayLinkPairing.
  const old = await requestMobilePairingOffer(server, {
    address: 'localhost',
    connectionMode: 'local-only'
  })
  expect(old.available).toBe(true)
  expect(gatewayLinkPairing).not.toHaveBeenCalled()

  // 1. same-network: omits BOTH link and relay (fixes Item 449 leak).
  const sameNet = await requestMobilePairingOffer(server, {
    address: 'localhost',
    routePolicy: 'same-network',
    gatewayRoutes: true
  })
  expect(sameNet.available).toBe(true)
  expect(gatewayLinkPairing).not.toHaveBeenCalled()
  if (sameNet.available) {
    const decoded = parsePairingCode(sameNet.pairingUrl)
    expect(decoded?.routePolicy).toBe('same-network')
    expect(decoded?.link).toBeUndefined()
    expect(decoded?.relay).toBeUndefined()
  }

  // 2. own-gateway: includes link ONLY, omits relay completely.
  const ownGw = await requestMobilePairingOffer(server, {
    address: 'localhost',
    routePolicy: 'own-gateway',
    gatewayRoutes: true
  })
  expect(ownGw.available).toBe(true)
  expect(gatewayLinkPairing).toHaveBeenCalledTimes(1)
  if (ownGw.available) {
    const decoded = parsePairingCode(ownGw.pairingUrl)
    expect(decoded?.routePolicy).toBe('own-gateway')
    expect(decoded?.link).toBe('wss://home-gw.ts.net/gateway/link/tunnel/tok')
    expect(decoded?.relay).toBeUndefined()
  }

  // 3. knotport-cloud: includes relay ONLY, omits link completely.
  const cloudOnly = await requestMobilePairingOffer(server, {
    address: 'localhost',
    routePolicy: 'knotport-cloud',
    gatewayRoutes: true
  })
  expect(cloudOnly.available).toBe(true)
  // gatewayLinkPairing must NOT be called again for knotport-cloud.
  expect(gatewayLinkPairing).toHaveBeenCalledTimes(1)
  if (cloudOnly.available) {
    const decoded = parsePairingCode(cloudOnly.pairingUrl)
    expect(decoded?.routePolicy).toBe('knotport-cloud')
    expect(decoded?.link).toBeUndefined()
    expect(decoded?.relay).toBeDefined()
  }

  // 4. auto: includes direct + link + relay.
  const autoOffer = await requestMobilePairingOffer(server, {
    address: 'localhost',
    routePolicy: 'auto',
    gatewayRoutes: true
  })
  expect(autoOffer.available).toBe(true)
  expect(gatewayLinkPairing).toHaveBeenCalledTimes(2)
  if (autoOffer.available) {
    const decoded = parsePairingCode(autoOffer.pairingUrl)
    expect(decoded?.routePolicy).toBe('auto')
    expect(decoded?.link).toBe('wss://home-gw.ts.net/gateway/link/tunnel/tok')
    expect(decoded?.relay).toBeDefined()
  }
})

it('preserves relayFailure and routePolicy via localFallback when Relay minting fails alongside a linked own gateway', async () => {
  const endpoint = 'ws://localhost:7768'
  const pairingUrl = makeOfferUrl(false)
  const calls: Parameters<PairingOfferServer['createMobilePairingOffer']>[0][] = []
  const relayFailure = {
    code: 'relay_rate_limited',
    stage: 'create_pairing_relay' as const,
    message: 'Relay rate limited'
  }
  const server: PairingOfferServer = {
    getNetworkExposureBindHost: vi.fn(),
    ensureNetworkExposure: vi.fn(),
    createPairingOffer: vi.fn(),
    getBoundWebSocketHost: vi.fn(),
    getWebSocketEndpoint: vi.fn(() => null),
    gatewayLinkPairing: vi.fn(async () => ({ link: 'wss://self-hosted.example.com' })),
    createMobilePairingOffer: async (args) => {
      calls.push(args)
      if (args.connectionMode !== 'local-only') {
        return {
          available: false,
          reason: 'relay_mint_failed',
          guidance: 'Retry',
          relayFailure
        }
      }
      return {
        available: true,
        pairingUrl,
        endpoint,
        deviceId: 'phone-fallback',
        webClientUrl: null,
        offerExpiresAt: null,
        connectionMode: 'local-only',
        routePolicy: args.routePolicy
      }
    }
  }

  const offer = await requestMobilePairingOffer(server, {
    address: 'localhost',
    routePolicy: 'auto',
    gatewayRoutes: true
  })

  expect(calls).toHaveLength(2)
  expect(calls[1]).toMatchObject({
    connectionMode: 'local-only',
    routePolicy: 'auto',
    localFallback: true
  })
  expect(offer).toMatchObject({
    available: true,
    routePolicy: 'auto',
    relayFailure
  })
})
