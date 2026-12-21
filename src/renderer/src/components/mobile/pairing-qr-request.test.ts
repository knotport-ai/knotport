import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestPairingQr } from './pairing-qr-request'

const offer = {
  available: true as const,
  qrDataUrl: 'data:image/png;base64,AA==',
  qrSize: 1,
  pairingUrl: 'knotport://pair#x',
  endpoint: 'ws://192.0.2.1:1',
  deviceId: 'device',
  connectionMode: 'local-only' as const,
  expiresAt: null
}
const refused = {
  available: false as const,
  reason: 'relay_mint_failed',
  relayFailure: {
    stage: 'create_pairing_relay' as const,
    code: 'relay_rate_limited',
    message: 'Relay rate limited'
  }
}

function stubGetPairingQr(...answers: unknown[]) {
  const getPairingQR = vi.fn()
  for (const answer of answers) {
    getPairingQR.mockResolvedValueOnce(answer)
  }
  vi.stubGlobal('window', { api: { mobile: { getPairingQR } } })
  return getPairingQR
}

describe('requestPairingQr', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('returns a code that includes the gateway service when the service answers', async () => {
    const getPairingQR = stubGetPairingQr({ ...offer, connectionMode: 'automatic' as const })
    const answer = await requestPairingQr(
      { connectionMode: 'automatic' },
      { withoutServiceOnFailure: true }
    )
    expect(answer).toEqual({
      result: { ...offer, connectionMode: 'automatic' },
      serviceFailure: null
    })
    expect(getPairingQR).toHaveBeenCalledTimes(1)
  })

  it('requests a transient localFallback code without locking the device to local-only when the service refuses', async () => {
    const getPairingQR = stubGetPairingQr(refused, offer)
    const answer = await requestPairingQr(
      { connectionMode: 'automatic', rotate: true },
      { withoutServiceOnFailure: true }
    )
    expect(answer).toEqual({ result: offer, serviceFailure: refused.relayFailure })
    expect(getPairingQR).toHaveBeenLastCalledWith({
      connectionMode: 'local-only',
      localFallback: true,
      rotate: true
    })
  })

  it('surfaces serviceFailure when an offer falls back onto a linked self-hosted gateway', async () => {
    const linkedFallbackOffer = { ...offer, relayFailure: refused.relayFailure }
    const getPairingQR = stubGetPairingQr(linkedFallbackOffer)
    const answer = await requestPairingQr(
      { connectionMode: 'automatic', gatewayRoutes: true },
      { withoutServiceOnFailure: true }
    )
    expect(answer).toEqual({
      result: linkedFallbackOffer,
      serviceFailure: refused.relayFailure
    })
    expect(getPairingQR).toHaveBeenCalledTimes(1)
  })

  it('asks once and reports the refusal when no gateway service is saved', async () => {
    const getPairingQR = stubGetPairingQr(refused)
    const answer = await requestPairingQr(
      { connectionMode: 'automatic' },
      { withoutServiceOnFailure: false }
    )
    expect(answer).toEqual({ result: refused, serviceFailure: null })
    expect(getPairingQR).toHaveBeenCalledTimes(1)
  })
})
