import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CoalescedNotice } from './coalesced-notice'

describe('CoalescedNotice', () => {
  const told = vi.fn()
  let notice: CoalescedNotice

  beforeEach(() => {
    vi.useFakeTimers()
    told.mockReset()
    notice = new CoalescedNotice(1_000)
    notice.on(told)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('tells the first at once and the rest of a burst together', () => {
    for (let count = 0; count < 20; count += 1) {
      notice.notify()
    }
    expect(told).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(999)
    expect(told).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(told).toHaveBeenCalledTimes(2)
  })

  it('leaves no timer running once it is quiet', () => {
    notice.notify()
    notice.notify()
    vi.advanceTimersByTime(2_000)
    expect(told).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('forgets what was not told yet, and tells the next at once', () => {
    notice.notify()
    notice.notify()
    notice.clear()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(5_000)
    expect(told).toHaveBeenCalledTimes(1)
    notice.notify()
    expect(told).toHaveBeenCalledTimes(2)
  })

  it('tells nobody after they left or it stopped', () => {
    const left = vi.fn()
    notice.on(left)()
    notice.notify()
    expect(left).not.toHaveBeenCalled()
    notice.notify()
    notice.stop()
    expect(vi.getTimerCount()).toBe(0)
    expect(told).toHaveBeenCalledTimes(1)
  })
})
