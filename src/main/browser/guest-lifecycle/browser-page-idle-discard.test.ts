import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserGuestIdleDiscardRequest } from '../../../shared/browser/guest-lifecycle/browser-guest-discard-protection'
import type { SystemMemoryLevel } from '../../memory/system-memory-pressure'

vi.mock('../../power/awake-clock', () => ({ getSystemAwakeClock: () => ({ now: () => 0 }) }))
vi.mock('../../power/system-power-lifecycle', () => ({
  getSystemPowerState: () => 'awake',
  subscribeSystemPowerLifecycle: () => () => {}
}))

const { createBrowserPageIdleDiscard } = await import('./browser-page-idle-discard')

const MIN = 60_000
const HOUR = 60 * MIN

describe('urgent discard under memory pressure', () => {
  let level: SystemMemoryLevel = 'none'
  let reads = 0
  let scheduler: ReturnType<typeof createBrowserPageIdleDiscard>
  const sent: BrowserGuestIdleDiscardRequest[] = []
  const report = (pageId: string, guestId: number, visible: boolean, generation = 1) =>
    scheduler.report(
      { browserPageId: pageId, webContentsId: guestId, generation, visible },
      7,
      (request) => sent.push(request)
    )
  const sentIds = () => sent.map((request) => request.browserPageId)
  // The app's periodic memory sample, which urgent freeing shares instead of owning a timer.
  let sample = () => {}
  const tick = () => sample()

  beforeEach(() => {
    vi.useFakeTimers()
    level = 'none'
    reads = 0
    sent.length = 0
    scheduler = createBrowserPageIdleDiscard({
      now: () => Date.now(),
      awake: () => true,
      subscribe: () => () => {},
      memoryLevel: () => {
        reads += 1
        return level
      },
      subscribeMemorySamples: (listener) => {
        sample = listener
        return () => {}
      }
    })
  })
  afterEach(() => {
    scheduler.dispose()
    vi.useRealTimers()
  })

  it('frees only the oldest page hidden 10 minutes, and only while memory is critical', () => {
    report('old', 1, false)
    vi.advanceTimersByTime(5 * MIN)
    report('newer', 2, false)
    vi.advanceTimersByTime(6 * MIN)
    expect(sent).toHaveLength(0)

    level = 'critical'
    tick()
    expect(sentIds()).toEqual(['old'])
    expect(scheduler.admit('old', 1, sent[0]!.policyToken)).toBe(true)

    // 'newer' has been hidden under 10 minutes; pressure alone never frees a page seen that recently.
    scheduler.retired('old', 1)
    scheduler.destroyed('old', 1)
    vi.advanceTimersByTime(2 * MIN)
    tick()
    expect(sentIds()).toEqual(['old'])
    level = 'none'
    vi.advanceTimersByTime(5 * MIN)
    tick()
    expect(sentIds()).toEqual(['old'])
  })

  it('keeps the normal Memory Saver free for a page that refused an urgent one', () => {
    report('page', 1, false)
    level = 'critical'
    vi.advanceTimersByTime(11 * MIN)
    tick()
    expect(sentIds()).toEqual(['page'])
    scheduler.refuse('page', 1, sent[0]!.policyToken)

    // Refused pages aren't asked again under pressure, but still get their 4-hour attempt.
    vi.advanceTimersByTime(HOUR)
    tick()
    expect(sentIds()).toEqual(['page'])
    level = 'none'
    vi.advanceTimersByTime(3 * HOUR)
    expect(sentIds()).toEqual(['page', 'page'])
    expect(scheduler.admit('page', 1, sent[1]!.policyToken)).toBe(true)
  })

  it('refuses an urgent free whose pressure cleared before admission', () => {
    report('page', 1, false)
    level = 'critical'
    vi.advanceTimersByTime(11 * MIN)
    tick()
    expect(sentIds()).toEqual(['page'])
    level = 'none'
    expect(scheduler.admit('page', 1, sent[0]!.policyToken)).toBe(false)
  })

  it('owns no timer and reads memory only on the shared sample while a page could be freed', () => {
    tick()
    expect(reads).toBe(0)
    for (let page = 0; page < 300; page++) {
      report(`page-${page}`, page + 1, false)
    }
    const timers = vi.getTimerCount()
    level = 'moderate'
    for (let step = 0; step < 6; step++) {
      tick()
      vi.advanceTimersByTime(10_000)
    }
    expect(reads).toBe(6)
    expect(sent).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(timers)
  })

  it('never lets a late duplicate refusal of an urgent free settle the normal attempt after it', () => {
    report('page', 1, false)
    vi.advanceTimersByTime(4 * HOUR - 30_000)
    level = 'critical'
    tick()
    expect(sentIds()).toEqual(['page'])
    const urgentToken = sent[0]!.policyToken
    scheduler.refuse('page', 1, urgentToken)
    vi.advanceTimersByTime(MIN)
    expect(sentIds()).toEqual(['page', 'page'])
    // Main and the renderer each refuse; the renderer's copy arrives after the normal request went out.
    scheduler.refuse('page', 1, urgentToken)
    expect(scheduler.admit('page', 1, sent[1]!.policyToken)).toBe(true)
  })
})

describe('hidden-live LRU budget, moderate pressure, pinned exclusions, revisit decay, and host computer-use guard', () => {
  let level: SystemMemoryLevel = 'none'
  let computerUseRemainingMs = 0
  let scheduler: ReturnType<typeof createBrowserPageIdleDiscard>
  const sent: BrowserGuestIdleDiscardRequest[] = []
  let sample = () => {}

  const report = (
    pageId: string,
    guestId: number,
    visible: boolean,
    generation = 1,
    pinned?: boolean
  ) =>
    scheduler.report(
      { browserPageId: pageId, webContentsId: guestId, generation, visible, pinned },
      7,
      (request) => sent.push(request)
    )
  const sentIds = () => sent.map((request) => request.browserPageId)

  beforeEach(() => {
    vi.useFakeTimers()
    level = 'none'
    computerUseRemainingMs = 0
    sent.length = 0
    scheduler = createBrowserPageIdleDiscard({
      now: () => Date.now(),
      awake: () => true,
      subscribe: () => () => {},
      memoryLevel: () => level,
      subscribeMemorySamples: (listener) => {
        sample = listener
        return () => {}
      },
      hostComputerUseRemainingMs: () => computerUseRemainingMs
    })
  })

  afterEach(() => {
    scheduler.dispose()
    vi.useRealTimers()
  })

  it('evicts oldest hidden pages beyond maxHiddenLive after 15-minute grace and respects max 4 in-flight', () => {
    scheduler.configure({ enabled: true, idleMs: 4 * HOUR, maxHiddenLive: 3 })
    for (let i = 1; i <= 8; i++) {
      report(`tab-${i}`, i, false)
      vi.advanceTimersByTime(MIN)
    }
    // At t = 8m, oldest tab-1 has been hidden 8m (< 15m grace): nothing sent.
    expect(sent).toHaveLength(0)

    // Advance so tabs 1..5 have all crossed 15m grace; at most 4 are in-flight at once.
    vi.advanceTimersByTime(15 * MIN)
    expect(sentIds()).toEqual(['tab-1', 'tab-2', 'tab-3', 'tab-4'])
    for (const req of sent) {
      expect(scheduler.admit(req.browserPageId, req.webContentsId, req.policyToken)).toBe(true)
    }

    // Retire & destroy first 4 -> 4 remain (> cap 3), so tab-5 dispatches next, leaving 3 live.
    for (const req of sent.slice()) {
      scheduler.retired(req.browserPageId, req.webContentsId)
      scheduler.destroyed(req.browserPageId, req.webContentsId)
    }
    vi.advanceTimersByTime(0)
    expect(sentIds()).toEqual(['tab-1', 'tab-2', 'tab-3', 'tab-4', 'tab-5'])
    expect(scheduler.admit('tab-5', 5, sent[4]!.policyToken)).toBe(true)
    scheduler.retired('tab-5', 5)
    scheduler.destroyed('tab-5', 5)

    // Remaining tabs 6, 7, 8 match maxHiddenLive = 3: no more budget discards.
    vi.advanceTimersByTime(HOUR)
    expect(sentIds()).toEqual(['tab-1', 'tab-2', 'tab-3', 'tab-4', 'tab-5'])
  })

  it('preserves exact legacy behavior when maxHiddenLive is 0', () => {
    scheduler.configure({ enabled: true, idleMs: 4 * HOUR, maxHiddenLive: 0 })
    for (let i = 1; i <= 10; i++) {
      report(`tab-${i}`, i, false)
    }
    vi.advanceTimersByTime(3 * HOUR)
    expect(sent).toHaveLength(0)
    vi.advanceTimersByTime(HOUR)
    expect(sent).toHaveLength(4)
  })

  it('re-indexes refused budget candidates for normal idle while evicting the next eligible tab', () => {
    scheduler.configure({ enabled: true, idleMs: 4 * HOUR, maxHiddenLive: 2 })
    report('protected', 1, false)
    vi.advanceTimersByTime(MIN)
    report('old-freeable', 2, false)
    vi.advanceTimersByTime(MIN)
    report('mid', 3, false)
    vi.advanceTimersByTime(MIN)
    report('newest', 4, false)

    vi.advanceTimersByTime(15 * MIN)
    // 4 candidates > cap 2: oldest two dispatched first.
    expect(sentIds()).toEqual(['protected', 'old-freeable'])
    // 'protected' refuses budget; it drops out of budget candidates so 3 remain > cap 2.
    scheduler.refuse('protected', 1, sent[0]!.policyToken)
    expect(scheduler.admit('old-freeable', 2, sent[1]!.policyToken)).toBe(true)
    scheduler.retired('old-freeable', 2)
    scheduler.destroyed('old-freeable', 2)

    // Remaining eligible budget candidates are 'mid' and 'newest' (= 2), so no more budget frees.
    vi.advanceTimersByTime(30 * MIN)
    expect(sentIds()).toEqual(['protected', 'old-freeable'])

    // 'protected' still gets its normal 4-hour idle attempt.
    vi.advanceTimersByTime(4 * HOUR)
    expect(sentIds()).toContain('protected')
  })

  it('rejects in-flight budget admission when maxHiddenLive is raised or disabled before admit', () => {
    scheduler.configure({ enabled: true, idleMs: 4 * HOUR, maxHiddenLive: 1 })
    report('a', 1, false)
    report('b', 2, false)
    vi.advanceTimersByTime(16 * MIN)
    expect(sentIds()).toEqual(['a'])

    scheduler.configure({ enabled: true, idleMs: 4 * HOUR, maxHiddenLive: 0 })
    expect(scheduler.admit('a', 1, sent[0]!.policyToken)).toBe(false)
  })

  it('tightens idle threshold to 30 minutes under moderate memory pressure (1 per sample)', () => {
    scheduler.configure({ enabled: true, idleMs: 4 * HOUR, maxHiddenLive: 0 })
    report('old', 1, false)
    vi.advanceTimersByTime(5 * MIN)
    report('newer', 2, false)
    vi.advanceTimersByTime(26 * MIN)

    level = 'moderate'
    sample()
    expect(sentIds()).toEqual(['old'])
    expect(scheduler.admit('old', 1, sent[0]!.policyToken)).toBe(true)
    scheduler.retired('old', 1)
    scheduler.destroyed('old', 1)

    // 'newer' has only been hidden 26 min (< 30 min): not freed yet.
    sample()
    expect(sentIds()).toEqual(['old'])

    vi.advanceTimersByTime(5 * MIN)
    sample()
    expect(sentIds()).toEqual(['old', 'newer'])
    // Clearing moderate pressure before admit rejects the pressure discard.
    level = 'none'
    expect(scheduler.admit('newer', 2, sent[1]!.policyToken)).toBe(false)
  })

  it('excludes pinned pages from idle, budget, pressure, urgent, and countHiddenLoadedPages', () => {
    scheduler.configure({ enabled: true, idleMs: 4 * HOUR, maxHiddenLive: 1 })
    report('pinned', 1, false, 1, true)
    report('normal', 2, false, 1, false)
    expect(scheduler.isPagePinned('pinned')).toBe(true)
    expect(scheduler.isPagePinned('normal')).toBe(false)

    vi.advanceTimersByTime(5 * HOUR)
    expect(sentIds()).toEqual(['normal'])
    scheduler.retired('normal', 2)
    scheduler.destroyed('normal', 2)

    level = 'critical'
    sample()
    expect(sentIds()).toEqual(['normal'])
    expect(scheduler.countHiddenLoadedPages(MIN, () => true)).toBe(0)

    // Unpinning while hidden restarts its grace window and allows future discard.
    level = 'none'
    report('pinned', 1, false, 2, false)
    expect(scheduler.isPagePinned('pinned')).toBe(false)
    vi.advanceTimersByTime(3 * HOUR)
    expect(sentIds()).toEqual(['normal'])
    vi.advanceTimersByTime(HOUR)
    expect(sentIds()).toEqual(['normal', 'pinned'])
  })

  it('allows critical urgent discard to bypass revisits > 15 and decays revisits after 24 awake hours', () => {
    scheduler.configure({ enabled: true, idleMs: 4 * HOUR, maxHiddenLive: 0 })
    let gen = 1
    for (let i = 0; i < 20; i++) {
      report('frequent', 1, false, gen++)
      vi.advanceTimersByTime(MIN)
      report('frequent', 1, true, gen++)
      vi.advanceTimersByTime(MIN)
    }
    report('frequent', 1, false, gen++)

    // Normal 4h idle does NOT discard within the 24h revisit hold window.
    vi.advanceTimersByTime(5 * HOUR)
    expect(sent).toHaveLength(0)

    // Critical pressure DOES bypass the revisit cap.
    level = 'critical'
    sample()
    expect(sentIds()).toEqual(['frequent'])
    expect(scheduler.admit('frequent', 1, sent[0]!.policyToken)).toBe(true)

    // Refuse urgent and drop back to healthy memory: after 24h revisit decay, normal idle fires.
    scheduler.refuse('frequent', 1, sent[0]!.policyToken)
    level = 'none'
    vi.advanceTimersByTime(20 * HOUR)
    expect(sentIds()).toEqual(['frequent', 'frequent'])
    expect(scheduler.admit('frequent', 1, sent[1]!.policyToken)).toBe(true)
  })

  it('vetoes proactive discard while host computer-use guard is active and resumes afterward', () => {
    scheduler.configure({ enabled: true, idleMs: 4 * HOUR, maxHiddenLive: 0 })
    report('tab', 1, false)
    computerUseRemainingMs = 60_000
    vi.advanceTimersByTime(4 * HOUR)
    expect(sent).toHaveLength(0)

    // Also blocks urgent/pressure sample while active.
    level = 'critical'
    sample()
    expect(sent).toHaveLength(0)

    // Once guard clears and retry timer fires, discard proceeds.
    level = 'none'
    computerUseRemainingMs = 0
    vi.advanceTimersByTime(60_000)
    expect(sentIds()).toEqual(['tab'])
    expect(scheduler.admit('tab', 1, sent[0]!.policyToken)).toBe(true)
  })
})
