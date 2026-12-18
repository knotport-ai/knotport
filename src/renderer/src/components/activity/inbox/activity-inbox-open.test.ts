import { describe, expect, it } from 'vitest'
import {
  holdActivityInboxOpen,
  readActivityInboxOpen,
  readActivityInboxVisit,
  subscribeActivityInboxOpen
} from './activity-inbox-open'

describe('activity inbox open visits', () => {
  it('numbers each opening, keeps one visit across nested holds and is null while closed', () => {
    const seen: (number | null)[] = []
    const unsubscribe = subscribeActivityInboxOpen(() => seen.push(readActivityInboxVisit()))
    expect(readActivityInboxOpen()).toBe(false)
    expect(readActivityInboxVisit()).toBeNull()
    const releaseFirst = holdActivityInboxOpen()
    const first = readActivityInboxVisit()
    expect(first).not.toBeNull()
    expect(readActivityInboxOpen()).toBe(true)
    // A second mount of the same visit shares its number.
    const releaseSecond = holdActivityInboxOpen()
    expect(readActivityInboxVisit()).toBe(first)
    releaseFirst()
    expect(readActivityInboxVisit()).toBe(first)
    releaseSecond()
    expect(readActivityInboxVisit()).toBeNull()
    expect(readActivityInboxOpen()).toBe(false)
    const releaseThird = holdActivityInboxOpen()
    expect(readActivityInboxVisit()).toBe((first ?? 0) + 1)
    releaseThird()
    unsubscribe()
    expect(seen).toEqual([first, first, first, null, (first ?? 0) + 1, null])
  })
})
