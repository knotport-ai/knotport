import { describe, expect, it } from 'vitest'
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
    expect(phone.open(initial, 'text')?.lane).toBe(1)
    const control = Buffer.from(desktop.seal(Buffer.from('control'), 'text', 0))
    time += elapsed
    const next = Buffer.from(desktop.seal(Buffer.from('two'), 'text', 1))
    expect(next.readUInt32BE(2)).toBe(1)
    const tampered = Buffer.from(next)
    tampered[tampered.length - 1] = tampered.at(-1)! ^ 1
    expect(phone.open(tampered, 'text')).toBeNull()
    expect(phone.open(next, 'text')?.payload).toEqual(new TextEncoder().encode('two'))
    expect(phone.open(initial, 'text')).toBeNull()
    expect(control.readUInt32BE(2)).toBe(0)
    expect(phone.open(control, 'text')?.lane).toBe(0)
    expect(desktop.open(phone.seal(Buffer.from('response'), 'text', 1), 'text')?.lane).toBe(1)
    phone.destroy()
    expect(phone.open(control, 'text')).toBeNull()
    desktop.destroy()
  })
})
