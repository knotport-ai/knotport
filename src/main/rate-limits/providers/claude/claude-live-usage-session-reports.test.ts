import { describe, expect, it } from 'vitest'
import {
  ClaudeLiveUsageSessionReports,
  type ClaudeLiveUsageOrigin
} from './claude-live-usage-session-reports'
import {
  readClaudeStatusLineForm,
  readClaudeStatusLineRateLimits
} from '../../../../shared/agent-usage/rate-limits/claude-statusline-rate-limits'

describe('ClaudeLiveUsageSessionReports', () => {
  it('bounds reset-adoption tracking to 64 sessions and prunes expired reset windows', () => {
    const reports = new ClaudeLiveUsageSessionReports()
    const now = 1_700_000_000_000
    const resetsAt = now + 60 * 60 * 1000
    const high = { usedPercent: 80, windowMinutes: 300, resetsAt, resetDescription: null }
    const low = { usedPercent: 5, windowMinutes: 300, resetsAt, resetDescription: null }

    reports.remember('session-0', null, { session: high, weekly: null }, now)
    expect(reports.recordReset('session-0', null, 'session', low, now)).toBe(true)
    reports.remember('session-0', null, { session: low, weekly: null }, now)

    for (let i = 1; i <= 500; i += 1) {
      const id = `session-${i}`
      reports.remember(id, null, { session: high, weekly: null }, now)
      expect(reports.recordReset(id, null, 'session', low, now)).toBe(false)
      reports.remember(id, null, { session: low, weekly: null }, now)
    }

    const counts = reports.getTrackedCounts()
    expect(counts.sessions).toBeLessThanOrEqual(64)
    expect(counts.maxResetAdopters).toBeLessThanOrEqual(64)

    // Once the reset window expires, the next lookup prunes the entry.
    const origin = { paneKey: null, notBefore: null }
    expect(reports.mayPredateReset('session-500', null, 'session', low, origin, resetsAt - 1)).toBe(
      true
    )
    expect(reports.mayPredateReset('session-500', null, 'session', low, origin, resetsAt + 1)).toBe(
      false
    )
    expect(reports.getTrackedCounts().resetWindows).toBe(0)
  })

  it('marks only known-repeating sessions as unchanged so unseen and sessionless reports are not frozen after a reset', () => {
    const reports = new ClaudeLiveUsageSessionReports()
    const now = 1_700_000_000_000
    const resetsAt = now + 60 * 60 * 1000
    const stale = { usedPercent: 80, windowMinutes: 300, resetsAt, resetDescription: null }
    const postReset = { usedPercent: 25, windowMinutes: 300, resetsAt, resetDescription: null }

    reports.remember('idle-pane', null, { session: stale, weekly: null }, now)

    expect(reports.isUnchanged('idle-pane', null, 'session', stale)).toBe(true)
    expect(reports.isUnchanged('idle-pane', null, 'session', postReset)).toBe(false)
    expect(reports.isUnchanged('new-pane', null, 'session', postReset)).toBe(false)
    expect(reports.isUnchanged(null, null, 'session', postReset)).toBe(false)
  })

  it('reads paneKey from statusline forms so one resumed session_id across two panes does not fabricate a reset', () => {
    const now = 1_700_000_000_000
    const resetsAtSec = Math.floor((now + 60 * 60 * 1000) / 1000)
    const formA = readClaudeStatusLineForm({
      paneKey: 'tab-1:leaf-a',
      configDir: '',
      payload: JSON.stringify({
        session_id: 'shared-conv',
        rate_limits: { five_hour: { used_percentage: 50, resets_at: resetsAtSec } }
      })
    })
    const formB = readClaudeStatusLineForm({
      paneKey: 'tab-2:leaf-b',
      configDir: '',
      payload: JSON.stringify({
        session_id: 'shared-conv',
        rate_limits: { five_hour: { used_percentage: 20, resets_at: resetsAtSec } }
      })
    })
    const eventA = readClaudeStatusLineRateLimits(formA!)
    const eventB = readClaudeStatusLineRateLimits(formB!)
    expect(eventA?.paneKey).toBe('tab-1:leaf-a')
    expect(eventB?.paneKey).toBe('tab-2:leaf-b')

    const keyA = JSON.stringify([eventA!.paneKey, eventA!.sessionId])
    const keyB = JSON.stringify([eventB!.paneKey, eventB!.sessionId])
    const reports = new ClaudeLiveUsageSessionReports()
    const winA = {
      usedPercent: 50,
      windowMinutes: 300,
      resetsAt: resetsAtSec * 1000,
      resetDescription: null
    }
    const winB = {
      usedPercent: 20,
      windowMinutes: 300,
      resetsAt: resetsAtSec * 1000,
      resetDescription: null
    }

    reports.remember(keyA, null, { session: winA, weekly: null }, now)
    expect(reports.recordReset(keyB, null, 'session', winB, now)).toBe(false)
  })

  it('bounds a status line reading by the running time of the session that obtained it', () => {
    const read = (cost: object | undefined) =>
      readClaudeStatusLineRateLimits(
        readClaudeStatusLineForm({
          payload: JSON.stringify({ cost, rate_limits: { five_hour: { used_percentage: 1 } } })
        })!
      )?.maxAgeMs
    expect(read({ total_duration_ms: 45_000 })).toBe(45_000)
    expect(read({ total_duration_ms: 0 })).toBe(0)
    expect(read({ total_duration_ms: -1 })).toBeNull()
    expect(read({ total_duration_ms: '45000' })).toBeNull()
    expect(read({})).toBeNull()
    expect(read(undefined)).toBeNull()
  })

  it('proves when a reading was obtained only from a changed report or the age of its session', () => {
    const reports = new ClaudeLiveUsageSessionReports()
    const now = 1_700_000_000_000
    const minute = 60_000
    const window = (usedPercent: number, windowMinutes: number) => ({
      usedPercent,
      windowMinutes,
      resetsAt: now + 60 * minute,
      resetDescription: null
    })
    const report = (session: number, weekly: number) => ({
      session: window(session, 300),
      weekly: window(weekly, 10080)
    })
    const opened = { paneKey: 'pane', notBefore: now }
    const unaged = { paneKey: 'pane', notBefore: null }
    const after = (
      id: string | null,
      session: number,
      weekly: number,
      origin: ClaudeLiveUsageOrigin = opened
    ) => reports.obtainedAfter(id, null, report(session, weekly), origin)

    expect(after('first', 30, 10)).toBe(now)
    expect(after('first', 30, 10, unaged)).toBeNull()
    expect(after(null, 30, 10)).toBeNull()

    reports.remember('first', null, report(30, 10), now + minute, opened)
    reports.remember('first', null, report(30, 10), now + 2 * minute, opened)
    // A redraw keeps the first report's proof; a change in either window follows the last redraw.
    expect(after('first', 30, 10)).toBe(now)
    expect(after('first', 30, 11)).toBe(now + 2 * minute)
    // `/clear` renames the session but its process still holds the reading it had.
    const cleared = { paneKey: 'pane', notBefore: now + 3 * minute }
    expect(after('cleared', 30, 10, cleared)).toBe(now)
    expect(after('cleared', 2, 1, cleared)).toBe(now + 3 * minute)
    expect(after('elsewhere', 30, 10, { ...cleared, paneKey: 'other' })).toBe(now + 3 * minute)

    expect(reports.isObtainedAfter(now + 5_000, now)).toBe(false)
    expect(reports.isObtainedAfter(now + 5_001, now)).toBe(true)
    expect(reports.isObtainedAfter(null, now)).toBe(false)
  })
})
