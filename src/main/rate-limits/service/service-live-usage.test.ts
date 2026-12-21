import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readClaudeStatusLineForm,
  readClaudeStatusLineRateLimits
} from '../../../shared/agent-usage/rate-limits/claude-statusline-rate-limits'
import { RateLimitService } from './rate-limit-service'

vi.mock('../../minimax/minimax-cookie-store', () => ({
  hasMiniMaxSessionCookie: async () => false
}))
vi.mock('../../minimax/minimax-api-key-store', () => ({ hasMiniMaxApiKey: async () => false }))
vi.mock('../../zcode/zcode-plan-api-key-store', () => ({ hasZcodePlanApiKey: async () => false }))
vi.mock('../../deepseek/deepseek-api-key-store', () => ({ hasDeepSeekApiKey: async () => false }))

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const start = Date.parse('2026-12-20T12:00:00Z')
const fiveHourReset = (start + 3 * HOUR) / SECOND
const sevenDayReset = (start + 4 * 24 * HOUR) / SECOND

let dir: string
let services: RateLimitService[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'knotport-claude-post-reset-'))
  services = []
  vi.useFakeTimers()
  vi.setSystemTime(start)
})

afterEach(() => {
  for (const service of services) {
    service.stop()
  }
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

async function launchKnotport(): Promise<RateLimitService> {
  const service = new RateLimitService()
  services.push(service)
  const configDir = join(dir, 'claude-home')
  service.setClaudeLiveRateLimitsFilePath(join(dir, 'claude-live-rate-limits.json'))
  service.setClaudeAuthPreparationResolver(async () => ({
    configDir,
    envPatch: { CLAUDE_CONFIG_DIR: configDir },
    provenance: 'profile:test-account'
  }))
  service.setProviderUsagePolicyResolver((provider) =>
    provider === 'claude' ? 'enabled' : 'disabled'
  )
  await service.refreshClaudeForTarget()
  return service
}

async function quitKnotport(service: RateLimitService): Promise<void> {
  await service.flushClaudeLiveRateLimitsPersistence()
  service.stop()
}

type Reading = { session?: number; weekly?: number }

/** A terminal session's status line, posted exactly as the managed script posts it. */
function terminalSession(id: string, paneKey = `tab:${id}`, startedAt = Date.now()) {
  return {
    post(service: RateLimitService, { session, weekly }: Reading): void {
      const form = readClaudeStatusLineForm({
        paneKey,
        configDir: join(dir, 'claude-home'),
        payload: JSON.stringify({
          session_id: id,
          cost: { total_duration_ms: Date.now() - startedAt },
          rate_limits: {
            ...(session === undefined
              ? {}
              : { five_hour: { used_percentage: session, resets_at: fiveHourReset } }),
            ...(weekly === undefined
              ? {}
              : { seven_day: { used_percentage: weekly, resets_at: sevenDayReset } })
          }
        })
      })
      const event = form && readClaudeStatusLineRateLimits(form)
      if (!event) {
        throw new Error('The status line post must carry a reading.')
      }
      service.ingestLiveClaudeRateLimits(event)
    }
  }
}

/** A chat's `rate_limit_event`, which arrives with the API response that carried it. */
function chatEvent(service: RateLimitService, id: string, { session, weekly }: Reading): void {
  service.ingestLiveClaudeRateLimits({
    configDir: join(dir, 'claude-home'),
    paneKey: id,
    sessionId: id,
    maxAgeMs: 0,
    fiveHour: session === undefined ? null : { used_percentage: session, resets_at: fiveHourReset },
    sevenDay: weekly === undefined ? null : { used_percentage: weekly, resets_at: sevenDayReset }
  })
}

async function shown(service: RateLimitService): Promise<(number | undefined)[]> {
  const { claude } = await service.getState()
  return [claude?.session?.usedPercent, claude?.weekly?.usedPercent]
}

describe('a free reset redeemed outside the sessions Knotport has heard from', () => {
  it('shows a fresh session at once over the reading restored after a restart, and keeps it', async () => {
    const first = await launchKnotport()
    const limited = terminalSession('limited')
    vi.advanceTimersByTime(MINUTE)
    limited.post(first, { session: 64, weekly: 100 })
    await quitKnotport(first)

    vi.advanceTimersByTime(10 * MINUTE)
    const restarted = await launchKnotport()
    expect(await shown(restarted)).toEqual([64, 100])

    const fresh = terminalSession('fresh')
    vi.advanceTimersByTime(8 * SECOND)
    fresh.post(restarted, { session: 2, weekly: 1 })
    expect(await shown(restarted)).toEqual([2, 1])

    // The limited pane outlived the restart and still redraws the reading it had before the reset.
    vi.advanceTimersByTime(MINUTE)
    limited.post(restarted, { session: 64, weekly: 100 })
    vi.advanceTimersByTime(MINUTE)
    limited.post(restarted, { session: 64, weekly: 100 })
    expect(await shown(restarted)).toEqual([2, 1])

    fresh.post(restarted, { session: 5, weekly: 1 })
    expect(await shown(restarted)).toEqual([5, 1])
    limited.post(restarted, { session: 7, weekly: 2 })
    expect(await shown(restarted)).toEqual([7, 2])

    await quitKnotport(restarted)
    expect(await shown(await launchKnotport())).toEqual([7, 2])
  })

  it('shows a fresh session at once after the limited one, even while that one keeps redrawing', async () => {
    const service = await launchKnotport()
    const limited = terminalSession('limited')
    vi.advanceTimersByTime(MINUTE)
    limited.post(service, { session: 100, weekly: 80 })

    vi.advanceTimersByTime(MINUTE)
    const fresh = terminalSession('fresh')
    vi.advanceTimersByTime(9 * SECOND)
    // A redraw is the same old reading, so it must not make the limit look newer than the session.
    limited.post(service, { session: 100, weekly: 80 })
    vi.advanceTimersByTime(SECOND)
    fresh.post(service, { session: 0, weekly: 80 })
    expect(await shown(service)).toEqual([0, 80])

    vi.advanceTimersByTime(MINUTE)
    limited.post(service, { session: 100, weekly: 80 })
    expect(await shown(service)).toEqual([0, 80])
  })

  it('shows a fresh chat at once, whose event is as new as the response that carried it', async () => {
    const first = await launchKnotport()
    chatEvent(first, 'limited-chat', { weekly: 100 })
    await quitKnotport(first)

    vi.advanceTimersByTime(MINUTE)
    const restarted = await launchKnotport()
    chatEvent(restarted, 'fresh-chat', { weekly: 3 })
    expect(await shown(restarted)).toEqual([undefined, 3])
  })
})

describe('readings that arrive out of order', () => {
  it('keeps the higher reading when overlapping turns finish within the same few seconds', async () => {
    const service = await launchKnotport()
    const [a, b] = [terminalSession('a'), terminalSession('b')]
    vi.advanceTimersByTime(HOUR)
    a.post(service, { session: 51, weekly: 20 })
    vi.advanceTimersByTime(2 * SECOND)
    b.post(service, { session: 50, weekly: 20 })
    chatEvent(service, 'chat-c', { session: 49, weekly: 19 })
    vi.advanceTimersByTime(SECOND)
    // A session opened inside the burst proves no order either.
    terminalSession('opened-in-burst').post(service, { session: 48, weekly: 19 })
    expect(await shown(service)).toEqual([51, 20])

    // Redrawing those readings later is still the same burst.
    vi.advanceTimersByTime(MINUTE)
    b.post(service, { session: 50, weekly: 20 })
    chatEvent(service, 'chat-c', { session: 49, weekly: 19 })
    expect(await shown(service)).toEqual([51, 20])
  })

  it('ignores an idle pane first heard from after a restart until its reading changes', async () => {
    const first = await launchKnotport()
    const idle = terminalSession('idle')
    vi.advanceTimersByTime(HOUR)
    terminalSession('busy').post(first, { session: 80, weekly: 40 })
    await quitKnotport(first)

    vi.advanceTimersByTime(MINUTE)
    const restarted = await launchKnotport()
    idle.post(restarted, { session: 30, weekly: 25 })
    vi.advanceTimersByTime(MINUTE)
    idle.post(restarted, { session: 30, weekly: 25 })
    expect(await shown(restarted)).toEqual([80, 40])

    // One API response reports both windows, so a change in either makes the whole reading new.
    vi.advanceTimersByTime(MINUTE)
    idle.post(restarted, { session: 31, weekly: 25 })
    expect(await shown(restarted)).toEqual([31, 25])
  })

  it('does not take the reading a cleared conversation inherits for a new one', async () => {
    const service = await launchKnotport()
    const idle = terminalSession('before-clear', 'tab:idle')
    vi.advanceTimersByTime(MINUTE)
    idle.post(service, { session: 30, weekly: 25 })
    vi.advanceTimersByTime(MINUTE)
    terminalSession('busy').post(service, { session: 80, weekly: 40 })

    vi.advanceTimersByTime(MINUTE)
    const cleared = terminalSession('after-clear', 'tab:idle')
    cleared.post(service, { session: 30, weekly: 25 })
    vi.advanceTimersByTime(MINUTE)
    cleared.post(service, { session: 30, weekly: 25 })
    expect(await shown(service)).toEqual([80, 40])
  })

  it('keeps the higher reading when a lower one does not say how old it is', async () => {
    const service = await launchKnotport()
    chatEvent(service, 'busy', { session: 80 })
    vi.advanceTimersByTime(HOUR)
    for (const sessionId of ['unknown-age', null]) {
      service.ingestLiveClaudeRateLimits({
        configDir: join(dir, 'claude-home'),
        sessionId,
        fiveHour: { used_percentage: 10, resets_at: fiveHourReset },
        sevenDay: null
      })
    }
    expect(await shown(service)).toEqual([80, undefined])
  })
})
