import { describe, expect, it } from 'vitest'
import { createCipheriv, createHash, hkdfSync } from 'node:crypto'
import { MobileE2EEV3NodeSession } from './mobile-e2ee-v3-node-session'

describe('E2EE v3 lane ratchet', () => {
  it.each([
    { threshold: 'frames', limits: { frames: 1, bytes: 100, ageMs: 100 }, elapsed: 0 },
    { threshold: 'bytes', limits: { frames: 10, bytes: 5, ageMs: 100 }, elapsed: 0 },
    { threshold: 'time', limits: { frames: 10, bytes: 100, ageMs: 100 }, elapsed: 100 }
  ])('advances at the $threshold threshold independently of other lanes', ({ limits, elapsed }) => {
    const secret = Buffer.alloc(64, 7)
    const transcript = Buffer.from('test transcript')
    let time = 0
    const desktop = new MobileE2EEV3NodeSession(
      secret,
      transcript,
      'desktop-to-mobile',
      () => time,
      limits
    )
    // Receipt of an authenticated epoch change is independent of the receiver's wall clock.
    const phone = new MobileE2EEV3NodeSession(
      secret,
      transcript,
      'mobile-to-desktop',
      () => 0,
      limits
    )
    const initial = desktop.seal(Buffer.from('one'), 'text', 1)
    expect(phone.open(initial)?.lane).toBe(1)
    const control = Buffer.from(desktop.seal(Buffer.from('control'), 'text', 0))
    time += elapsed
    const next = Buffer.from(desktop.seal(Buffer.from('two'), 'text', 1))
    expect(next.readUInt32BE(4)).toBe(1)
    const tampered = Buffer.from(next)
    tampered[tampered.length - 1] = tampered.at(-1)! ^ 1
    expect(phone.open(tampered)).toBeNull()
    expect(phone.open(next)?.payload).toEqual(new TextEncoder().encode('two'))
    expect(phone.open(initial)).toBeNull()
    expect(control.readUInt32BE(4)).toBe(0)
    expect(phone.open(control)?.lane).toBe(0)
    expect(desktop.open(phone.seal(Buffer.from('response'), 'text', 1))?.lane).toBe(1)
    phone.destroy()
    expect(phone.open(control)).toBeNull()
    desktop.destroy()
  })
})

describe('E2EE v3 binary format', () => {
  it('authenticates agentSession.cancel on lane zero with the full 16-byte header as AAD', () => {
    const secret = Buffer.alloc(64, 9)
    const transcript = Buffer.from('frame interoperability fixture')
    const hash = createHash('sha256').update(transcript).digest()
    const sessionId = Buffer.from(
      hkdfSync('sha256', secret, hash, 'knotport-mobile-e2ee/v3/session-id', 32)
    )
    const key = Buffer.from(
      hkdfSync('sha256', secret, hash, 'knotport-mobile-e2ee/v3/mobile-to-desktop/0', 32)
    )
    const phone = new MobileE2EEV3NodeSession(secret, transcript, 'mobile-to-desktop')
    const desktop = new MobileE2EEV3NodeSession(secret, transcript, 'desktop-to-mobile')
    const json = Buffer.from('{"id":"stop","method":"agentSession.cancel","params":{}}')
    const header = Buffer.from('03000000000000000000000000000000', 'hex')
    const iv = Buffer.alloc(12)

    const encode = (wireHeader: Buffer, payloadKind: number): Buffer => {
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.concat([sessionId, wireHeader, Buffer.from([0, payloadKind])]))
      const ciphertext = Buffer.concat([cipher.update(json), cipher.final()])
      return Buffer.concat([wireHeader, iv, cipher.getAuthTag(), ciphertext])
    }
    const expected = encode(header, 0)
    expect(Buffer.from(phone.seal(json, 'text', 0))).toEqual(expected)
    for (const flags of [2, 0x0100, 0x8001]) {
      const invalidHeader = Buffer.from(header)
      invalidHeader.writeUInt16BE(flags, 2)
      expect(desktop.open(encode(invalidHeader, flags & 1))).toBeNull()
    }
    const kindTampered = Buffer.from(expected)
    kindTampered.writeUInt16BE(1, 2)
    expect(desktop.open(kindTampered)).toBeNull()
    expect(desktop.open(expected)).toEqual({
      kind: 'text',
      lane: 0,
      payload: Uint8Array.from(json)
    })
    phone.destroy()
    desktop.destroy()
  })
})
