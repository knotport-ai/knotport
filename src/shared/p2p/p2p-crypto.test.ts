import { describe, expect, it } from 'vitest'
import {
  encodeBase64,
  generateEd25519KeyPair,
  generateX25519KeyPair,
  signPreKey
} from './p2p-crypto'
import { x3dhInitiate, x3dhRespond, type EndpointKeyBundle } from './p2p-x3dh'
import {
  deriveIdentityFingerprint,
  deriveRouteId,
  deriveSafetyHexFingerprint,
  deriveSafetyNumber,
  detectPeerKeyChange,
  formatP2pEndpointId,
  parseP2pEndpointId
} from './p2p-endpoint'
import {
  initRatchetReceiver,
  initRatchetSender,
  ratchetDecrypt,
  ratchetEncrypt
} from './p2p-ratchet'
import {
  decodeInnerPayload,
  encodeInnerPayload,
  MAX_RELAY_FILE_BYTES,
  type P2pInnerPayload
} from './p2p-wire'

describe('p2p endpoint identity & safety fingerprints', () => {
  it('parses and formats person, bot, and agent endpoints canonically', () => {
    expect(formatP2pEndpointId('person', 'acct_123', 'dev_a')).toBe('person:acct_123:dev_a')
    expect(parseP2pEndpointId('bot:pricing-bot:host_1').canonical).toBe('bot:pricing-bot:host_1')
    expect(parseP2pEndpointId('agent:run_42@dev_9').canonical).toBe('agent:run_42:dev_9')
    expect(() => parseP2pEndpointId('unknown:foo:bar')).toThrow()
    expect(() => parseP2pEndpointId('person:missing-device')).toThrow()
  })

  it('derives symmetric 60-digit safety numbers and detects key changes without auto-accept', () => {
    const aliceEd = generateEd25519KeyPair()
    const bobEd = generateEd25519KeyPair()
    const malloryEd = generateEd25519KeyPair()

    const ab = deriveSafetyNumber(aliceEd.publicKey, bobEd.publicKey)
    const ba = deriveSafetyNumber(bobEd.publicKey, aliceEd.publicKey)
    expect(ab).toBe(ba)
    expect(ab.split(' ')).toHaveLength(12)
    expect(ab.replace(/\s+/g, '')).toMatch(/^\d{60}$/)

    expect(deriveSafetyHexFingerprint(aliceEd.publicKey, bobEd.publicKey)).toBe(
      deriveSafetyHexFingerprint(bobEd.publicKey, aliceEd.publicKey)
    )
    expect(deriveIdentityFingerprint(aliceEd.publicKey).length).toBeGreaterThan(20)
    expect(deriveRouteId('person:alice:dev1', aliceEd.publicKey)).toBe(
      deriveRouteId('person:alice@dev1', aliceEd.publicKey)
    )

    const bobPubB64 = encodeBase64(bobEd.publicKey)
    const malloryPubB64 = encodeBase64(malloryEd.publicKey)
    expect(detectPeerKeyChange(bobPubB64, bobPubB64)).toBe('MATCH')
    expect(detectPeerKeyChange(bobPubB64, malloryPubB64)).toBe('KEY_CHANGED')
  })

  // Expected values were printed by knotport-server's `relay::protocol::derive_route_id`.
  it.each([
    [
      'person:acct_alice:dev_1',
      0x11,
      'f690902629e49e78f2580e8a0db3f305fadc3539db53713af5ff4ca32b8fcb91'
    ],
    [
      'person:acct_alice:dev_1',
      0x22,
      'e0fa20f281c485bf25a1973a6225fce985e371970f447bdbceb5743027f51416'
    ],
    ['bot:helper:host1', 0xff, '2e2efb89b305969c33dd928803f6ecdc158e7387c6035862433e2b19ce6f3993']
  ])('derives the relay server route for %s with key byte %i', (endpointId, keyByte, routeId) => {
    expect(deriveRouteId(endpointId, new Uint8Array(32).fill(keyByte))).toBe(routeId)
  })

  it('refuses to derive a relay route without a full identity key', () => {
    expect(() => deriveRouteId('person:alice:dev1', new Uint8Array(31))).toThrow(/32-byte/)
  })
})

describe('X3DH + Double Ratchet protocol', () => {
  function createBundle(useOpk: boolean) {
    const ed = generateEd25519KeyPair()
    const x25519 = generateX25519KeyPair()
    const spk = generateX25519KeyPair()
    const opk = generateX25519KeyPair()
    const spkSig = signPreKey(ed.privateKey, spk.publicKey, 1, 'person:bob:dev1')

    const bundle: EndpointKeyBundle = {
      endpointId: 'person:bob:dev1',
      identityEd25519Pub: encodeBase64(ed.publicKey),
      identityX25519Pub: encodeBase64(x25519.publicKey),
      signedPreKeyId: 1,
      signedPreKeyPub: encodeBase64(spk.publicKey),
      signedPreKeySig: encodeBase64(spkSig),
      oneTimePreKey: useOpk
        ? { id: 'opk_1', publicKeyBase64: encodeBase64(opk.publicKey) }
        : undefined,
      relayHints: [],
      updatedAt: '2026-12-08T00:00:00.000Z'
    }
    return { ed, x25519, spk, opk, bundle }
  }

  it('aborts X3DH when signed pre-key Ed25519 signature is forged', () => {
    const aliceX = generateX25519KeyPair()
    const { bundle } = createBundle(true)
    const tampered: EndpointKeyBundle = {
      ...bundle,
      signedPreKeyPub: encodeBase64(generateX25519KeyPair().publicKey)
    }
    expect(() => x3dhInitiate(aliceX, tampered)).toThrow(/signature verification failed/i)
  })

  it('completes X3DH + Double Ratchet round-trip, out-of-order decryption, DH ratchet step, and rejects tampering', () => {
    const aliceX = generateX25519KeyPair()
    const bob = createBundle(true)

    const init = x3dhInitiate(aliceX, bob.bundle)
    const resp = x3dhRespond({
      responderIdentityX25519: bob.x25519,
      responderSignedPreKeyPriv: bob.spk.privateKey,
      responderOneTimePreKeyPriv: bob.opk.privateKey,
      initiatorIdentityX25519Pub: aliceX.publicKey,
      initiatorEphemeralPub: init.ephemeralPublicKey
    })
    expect(Buffer.compare(Buffer.from(init.rootKey), Buffer.from(resp.rootKey))).toBe(0)

    const aad = new Uint8Array(Buffer.from('session-aad', 'utf8'))
    let aliceState = initRatchetSender(init.rootKey, bob.spk.publicKey)
    let bobState = initRatchetReceiver(resp.rootKey, bob.spk)

    // Alice sends 3 messages; Bob receives #2 before #0 and #1 (out-of-order).
    const m0 = ratchetEncrypt(aliceState, new Uint8Array(Buffer.from('msg-0', 'utf8')), aad)
    aliceState = m0.nextState
    const m1 = ratchetEncrypt(aliceState, new Uint8Array(Buffer.from('msg-1', 'utf8')), aad)
    aliceState = m1.nextState
    const m2 = ratchetEncrypt(aliceState, new Uint8Array(Buffer.from('msg-2', 'utf8')), aad)
    aliceState = m2.nextState

    const d2 = ratchetDecrypt(bobState, m2.header, m2.ciphertext, m2.nonce, aad)
    bobState = d2.nextState
    expect(Buffer.from(d2.plaintext).toString('utf8')).toBe('msg-2')

    const d0 = ratchetDecrypt(bobState, m0.header, m0.ciphertext, m0.nonce, aad)
    bobState = d0.nextState
    expect(Buffer.from(d0.plaintext).toString('utf8')).toBe('msg-0')

    const d1 = ratchetDecrypt(bobState, m1.header, m1.ciphertext, m1.nonce, aad)
    bobState = d1.nextState
    expect(Buffer.from(d1.plaintext).toString('utf8')).toBe('msg-1')

    // Bob replies, advancing the DH ratchet step with a fresh DH public key.
    const b0 = ratchetEncrypt(bobState, new Uint8Array(Buffer.from('reply-from-bob', 'utf8')), aad)
    bobState = b0.nextState
    const alicePrevDh = aliceState.dhSelfPub
    const da0 = ratchetDecrypt(aliceState, b0.header, b0.ciphertext, b0.nonce, aad)
    aliceState = da0.nextState
    expect(Buffer.from(da0.plaintext).toString('utf8')).toBe('reply-from-bob')
    expect(aliceState.dhSelfPub).not.toBe(alicePrevDh)

    // Tampered ciphertext must be rejected.
    const aNext = ratchetEncrypt(aliceState, new Uint8Array(Buffer.from('secret', 'utf8')), aad)
    const tamperedCt = new Uint8Array(aNext.ciphertext)
    tamperedCt[0] ^= 0xff
    expect(() => ratchetDecrypt(bobState, aNext.header, tamperedCt, aNext.nonce, aad)).toThrow()
  })

  it('validates all typed inner payloads and enforces 100 MiB relay cap constant', () => {
    expect(MAX_RELAY_FILE_BYTES).toBe(100 * 1024 * 1024)
    const payloads: P2pInnerPayload[] = [
      {
        type: 'p2p.chat.message',
        messageId: 'm1',
        body: 'hello private world',
        createdAt: '2026-12-08T00:00:00.000Z'
      },
      {
        type: 'p2p.delegation.request',
        delegationId: 'del_1',
        subject: 'Review private diff',
        details: 'Confidential repo patch',
        requestedBy: 'person:alice:dev1',
        createdAt: '2026-12-08T00:00:00.000Z'
      },
      {
        type: 'p2p.delegation.result',
        delegationId: 'del_1',
        status: 'done',
        resultText: 'Looks clean',
        updatedAt: '2026-12-08T00:01:00.000Z'
      },
      {
        type: 'p2p.ucp.negotiation',
        negotiationId: 'ucp_1',
        stage: 'offer',
        termsJson: '{"priceCents":4200}',
        createdAt: '2026-12-08T00:02:00.000Z'
      }
    ]
    for (const payload of payloads) {
      const encoded = encodeInnerPayload(payload)
      expect(decodeInnerPayload(encoded)).toEqual(payload)
    }
  })
})
