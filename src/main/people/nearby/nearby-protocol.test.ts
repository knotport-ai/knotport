import { describe, expect, it } from 'vitest'
import type {
  NearbyBase,
  NearbyTranscript
} from '../../../shared/conversations/nearby-people-proof'
import { nearbyCode, nearbyKeys, validNearbyHeader } from './nearby-protocol'

const key = (byte: number) => Buffer.alloc(32, byte).toString('base64url')

const base: NearbyBase = [
  'knotport-nearby/v1',
  '90008f20-aac0-42de-948e-06ca43273059',
  1240,
  [
    key(3),
    'acct_test_alice',
    'dev_test_alice',
    key(4),
    'pOCSkrZRwni5dyxWn1-puxPZBrRqtoyd-dwrRAn4ogk'
  ],
  [key(5), 'acct_test_bob', 'dev_test_bob', key(6), 'zo060cy2M-x7cMF4FKXHbs0CloUFDTRHRboFhw5YfVk']
]

describe('Nearby contact authentication', () => {
  it('derives the same transcript-bound comparison code from either role', () => {
    const transcript: NearbyTranscript = [base, key(7), key(8)]
    const alice = nearbyKeys(base, Buffer.alloc(32, 1), base[4][4])
    const bob = nearbyKeys(base, Buffer.alloc(32, 2), base[3][4])

    expect(alice.sas.toString('hex')).toBe(
      '0a02d1b87b06ab70354c708cf573bd65b7432fe76bcd00ecf1c311e83bb6e725'
    )
    expect(bob.frame).toEqual(alice.frame)
    expect(nearbyCode(alice.sas, transcript)).toBe('563930')
    expect(nearbyCode(bob.sas, transcript)).toBe('563930')
    expect(nearbyCode(bob.sas, [base, key(8), key(7)])).not.toBe('563930')
    expect(() => nearbyKeys(base, Buffer.alloc(32, 1), key(0))).toThrow(
      'Invalid Nearby key agreement'
    )
  })

  it('refuses an expired header or an attestation replayed into the wrong role', () => {
    const initiator = { participant: base[3], expiresAt: 1250 }
    const responder = { participant: base[4], expiresAt: 1250 }
    const header = {
      v: 1 as const,
      sessionId: base[1],
      expiresAt: base[2],
      initiatorAttestationId: base[3][0],
      responderAttestationId: base[4][0]
    }

    expect(validNearbyHeader(header, initiator, responder, 1239)).toBe(true)
    expect(validNearbyHeader(header, initiator, responder, 1240)).toBe(false)
    expect(validNearbyHeader(header, responder, initiator, 1239)).toBe(false)
  })
})
