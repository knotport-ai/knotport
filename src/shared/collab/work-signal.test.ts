import { describe, expect, it } from 'vitest'
import { isSignalLive, workSignalText, WORK_SIGNAL_TTL_MS } from './work-signal'

describe('work signals', () => {
  it('are live until their expiry, not at it', () => {
    const signal = { expiresAt: WORK_SIGNAL_TTL_MS }
    expect(isSignalLive(signal, WORK_SIGNAL_TTL_MS - 1)).toBe(true)
    expect(isSignalLive(signal, WORK_SIGNAL_TTL_MS)).toBe(false)
  })

  it('read back as the agent wrote them', () => {
    expect(
      workSignalText({ intent: 'Tighten checks', touching: ['relay ids'], assumes: ['22 long'] })
    ).toBe('Tighten checks\nrelay ids\n22 long')
  })
})
