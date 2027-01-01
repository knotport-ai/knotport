import { describe, expect, it } from 'vitest'
import type { AlertOutcome } from '../../attention/attention-alert'
import { PushBurstSlots, pushBurstHolder } from './push-burst-slots'

describe('PushBurstSlots', () => {
  it('releases stale coverage and admits a new push after the clock moves backwards', async () => {
    const slots = new PushBurstSlots()
    const holder = pushBurstHolder('phone', 'digest')
    const slot = slots.reserve(holder, 'subject', 60_000)
    if (!slot) {
      throw new Error('the first push must hold its slot')
    }
    slots.recordDelivery(slot, {
      digest: Promise.resolve('digest'),
      outcome: Promise.resolve('sent')
    })
    const devices = [{ deviceId: 'phone', pushRegistration: { tokenDigest: 'digest' } }]
    const request = { subject: 'subject', tokenDigests: ['digest'] }
    expect(await slots.coveredDigests(devices, request, 61_000)).toEqual(['digest'])
    expect(await slots.coveredDigests(devices, request, 1_000)).toEqual([])
    expect(slots.reserve(holder, 'subject', 1_000)).not.toBeNull()
    expect(slots.reserve(holder, 'subject', 1_001)).toBeNull()
    expect(slots.reserve(holder, 'subject', 6_000)).not.toBeNull()
  })

  it.each<[AlertOutcome, boolean]>([
    ['sent', false],
    ['failed', true],
    ['none', true]
  ])('lets the next one through at once after a push that ended as %s: %s', async (ended, free) => {
    const slots = new PushBurstSlots()
    const outcome = Promise.withResolvers<AlertOutcome>()
    const digest = Promise.resolve(undefined)
    slots.recordDelivery(slots.reserve('phone', 'news', 1_000)!, {
      digest,
      outcome: outcome.promise
    })
    // While it is on its way it holds the slot, and what it keeps back shares its end.
    expect(slots.reserve('phone', 'news', 2_000)).toBeNull()
    const kept = slots.heldBy('phone', 'news')
    outcome.resolve(ended)
    expect(await kept).toBe(ended)
    expect(slots.reserve('phone', 'news', 3_000) !== null).toBe(free)
  })

  it('knows of nothing sent in a slot whose push was never made', async () => {
    const slots = new PushBurstSlots()
    slots.reserve('phone', 'news', 1_000)
    // To be tried again, rather than taken for a phone that is not there.
    expect(await slots.heldBy('phone', 'news')).toBe('failed')
  })

  it('takes no slot from a later push when an earlier one fails', async () => {
    const slots = new PushBurstSlots()
    const digest = Promise.resolve(undefined)
    const first = Promise.withResolvers<AlertOutcome>()
    slots.recordDelivery(slots.reserve('phone', 'news', 1_000)!, { digest, outcome: first.promise })
    const later = { digest, outcome: Promise.resolve('sent' as const) }
    slots.recordDelivery(slots.reserve('phone', 'news', 7_000)!, later)
    first.resolve('failed')
    await first.promise
    expect(slots.reserve('phone', 'news', 8_000)).toBeNull()
    expect(await slots.heldBy('phone', 'news')).toBe('sent')
  })
})
