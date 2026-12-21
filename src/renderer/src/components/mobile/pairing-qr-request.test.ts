import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestPairingQr } from './pairing-qr-request'

const offer = {
  available: true as const,
  qrDataUrl: 'data:image/png;base64,AA==',
  qrSize: 1,
  pairingUrl: 'knotport://pair#x',
  endpoint: 'ws://192.0.2.1:1',
  deviceId: 'device'
}
const refused = {
  available: false as const,
  reason: 'relay_mint_failed',
  relayFailure: { stage: 'mint' as const, code: 'relay_rate_limited' }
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
    const getPairingQR = stubGetPairingQr(offer)
    const answer = await requestPairingQr(
      { connectionMode: 'automatic' },
      { withoutServiceOnFailure: true }
    )
    expect(answer).toEqual({ result: offer, serviceFailure: null })
    expect(getPairingQR).toHaveBeenCalledTimes(1)
  })

  it('still returns a code for the local network when the service refuses, with the reason', async () => {
    const getPairingQR = stubGetPairingQr(refused, offer)
    const answer = await requestPairingQr(
      { connectionMode: 'automatic', rotate: true },
      { withoutServiceOnFailure: true }
    )
    expect(answer).toEqual({ result: offer, serviceFailure: refused.relayFailure })
    expect(getPairingQR).toHaveBeenLastCalledWith({ connectionMode: 'local-only', rotate: true })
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
