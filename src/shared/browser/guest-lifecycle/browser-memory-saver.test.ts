import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BROWSER_MEMORY_SAVER_HOURS,
  DEFAULT_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE,
  MAX_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE,
  getEffectiveBrowserMemorySaverMaxHiddenLive,
  readBrowserMemorySaverPolicy
} from './browser-memory-saver'

describe('browser-memory-saver policy', () => {
  it('defaults to enabled, 4 hours idle, and 6 hidden live tabs', () => {
    expect(readBrowserMemorySaverPolicy(undefined)).toEqual({
      enabled: true,
      idleMs: DEFAULT_BROWSER_MEMORY_SAVER_HOURS * 60 * 60_000,
      maxHiddenLive: DEFAULT_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE
    })
  })

  it('clamps maxHiddenLive cleanly and preserves 0 as explicit disabled parity', () => {
    expect(getEffectiveBrowserMemorySaverMaxHiddenLive(0)).toBe(0)
    expect(getEffectiveBrowserMemorySaverMaxHiddenLive(-5)).toBe(0)
    expect(getEffectiveBrowserMemorySaverMaxHiddenLive(3.4)).toBe(3)
    expect(getEffectiveBrowserMemorySaverMaxHiddenLive(999)).toBe(
      MAX_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE
    )
    expect(getEffectiveBrowserMemorySaverMaxHiddenLive(Number.NaN)).toBe(
      DEFAULT_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE
    )
    expect(
      readBrowserMemorySaverPolicy({
        browserGuestWorktreeRetentionBudget: true,
        browserMemorySaverHours: 2,
        browserMemorySaverMaxHiddenLive: 0
      })
    ).toEqual({
      enabled: true,
      idleMs: 2 * 60 * 60_000,
      maxHiddenLive: 0
    })
  })
})
