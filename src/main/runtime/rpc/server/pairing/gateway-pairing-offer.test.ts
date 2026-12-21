import { expect, it, vi } from 'vitest'
import {
  encodePairingOffer,
  parsePairingCode
} from '../../../../../shared/remote-runtime/pairing/pairing'
import { requestMobilePairingOffer, type PairingOfferServer } from './pairing-offer-requests'

it('keeps QR links and pasted codes unchanged unless gateway routes were requested', async () => {
  const endpoint = 'ws://localhost:7768'
  const pairingUrl = encodePairingOffer({
    v: 2,
    endpoint,
    deviceToken: 'fixture',
    publicKeyB64: 'fixture',
    scope: 'mobile'
  })
  const gatewayLinkPairing = vi.fn(async () => ({
    link: 'wss://relay.example.com'
  }))
  const server: PairingOfferServer = {
    getNetworkExposureBindHost: vi.fn(),
    ensureNetworkExposure: vi.fn(),
    createPairingOffer: vi.fn(),
    getBoundWebSocketHost: vi.fn(),
    getWebSocketEndpoint: vi.fn(() => null),
    gatewayLinkPairing,
    createMobilePairingOffer: async () => ({
      available: true,
      pairingUrl,
      endpoint,
      deviceId: 'phone',
      webClientUrl: null,
      offerExpiresAt: null,
      connectionMode: 'local-only'
    })
  }
  const args = { address: 'localhost', connectionMode: 'local-only' } as const
  const old = await requestMobilePairingOffer(server, args)
  expect(old).toMatchObject({ available: true, pairingUrl })
  expect(gatewayLinkPairing).not.toHaveBeenCalled()
  expect(parsePairingCode(pairingUrl.split('=')[1]!)).toEqual(parsePairingCode(pairingUrl))
  const extended = await requestMobilePairingOffer(server, { ...args, gatewayRoutes: true })
  expect(extended.available).toBe(true)
  if (extended.available) {
    const decoded = parsePairingCode(extended.pairingUrl)
    expect(decoded).toMatchObject({ endpoint, link: 'wss://relay.example.com' })
    expect(decoded).not.toHaveProperty('cloud')
  }
})

it('preserves relayFailure and uses localFallback when Knotport Gateway minting fails alongside a linked self-hosted gateway', async () => {
  const endpoint = 'ws://localhost:7768'
  const pairingUrl = encodePairingOffer({
    v: 2,
    endpoint,
    deviceToken: 'fixture',
    publicKeyB64: 'fixture',
    scope: 'mobile'
  })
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
        connectionMode: 'local-only'
      }
    }
  }

  const offer = await requestMobilePairingOffer(server, {
    address: 'localhost',
    connectionMode: 'automatic',
    gatewayRoutes: true
  })

  expect(calls).toHaveLength(2)
  expect(calls[1]).toMatchObject({
    connectionMode: 'local-only',
    localFallback: true
  })
  expect(offer).toMatchObject({
    available: true,
    relayFailure
  })
})
