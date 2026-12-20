import { afterEach, describe, expect, it } from 'vitest'
import {
  getHostComputerUseGuardRemainingMs,
  HOST_COMPUTER_USE_GUARD_MS,
  isHostComputerUseActive,
  noteHostComputerUseActivity,
  resetHostComputerUseActivityForTest
} from './computer'

describe('host computer-use guard', () => {
  afterEach(() => {
    resetHostComputerUseActivityForTest()
  })

  it('remains inactive until host computer-use activity is recorded and expires after 60s', () => {
    expect(isHostComputerUseActive(10_000)).toBe(false)
    expect(getHostComputerUseGuardRemainingMs(10_000)).toBe(0)

    noteHostComputerUseActivity(10_000)
    expect(isHostComputerUseActive(10_000)).toBe(true)
    expect(getHostComputerUseGuardRemainingMs(10_000)).toBe(HOST_COMPUTER_USE_GUARD_MS)
    expect(isHostComputerUseActive(10_000 + HOST_COMPUTER_USE_GUARD_MS - 1)).toBe(true)
    expect(getHostComputerUseGuardRemainingMs(10_000 + HOST_COMPUTER_USE_GUARD_MS - 1)).toBe(1)

    expect(isHostComputerUseActive(10_000 + HOST_COMPUTER_USE_GUARD_MS)).toBe(false)
    expect(getHostComputerUseGuardRemainingMs(10_000 + HOST_COMPUTER_USE_GUARD_MS)).toBe(0)
  })
})
