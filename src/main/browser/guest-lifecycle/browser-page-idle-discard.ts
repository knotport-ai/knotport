import { BrowserGuestPriorityIndex } from '../../../shared/browser/guest-lifecycle/browser-guest-priority-index'
import type {
  BrowserGuestIdleDiscardToken,
  BrowserGuestVisibilityReport
} from '../../../shared/browser/guest-lifecycle/browser-guest-discard-protection'
import {
  readBrowserMemorySaverPolicy,
  type BrowserMemorySaverPolicy
} from '../../../shared/browser/guest-lifecycle/browser-memory-saver'
import { getSystemAwakeClock } from '../../power/awake-clock'
import { onHostMemorySample } from '../../memory/host-memory-sample-tick'
import { readSystemMemoryLevel, type SystemMemoryLevel } from '../../memory/system-memory-pressure'
import { getHostComputerUseGuardRemainingMs } from '../../runtime/rpc/methods/computer/computer'
import {
  applyBrowserMemorySaverE2EPolicy,
  getEffectiveBudgetGraceMs,
  getEffectivePressureIdleMs,
  getEffectiveRevisitDecayMs,
  getEffectiveUrgentHiddenMs
} from './browser-memory-saver-e2e-overrides'
import { createBrowserPageUrgentDiscard } from './browser-page-urgent-discard'
import {
  isWaitingHiddenEpisode,
  type IdleDiscardEpisode,
  type IdleDiscardReason
} from './browser-page-idle-episode'
import {
  applyIdleDiscardRefusal,
  buildReportedIdleDiscardEpisode,
  computeNextIdleDiscardDelayMs,
  countInFlightBudgetDiscards,
  indexIdleDiscardEpisode,
  isIdleDiscardEpisodeDue,
  isStaleOrDuplicateReport,
  matchPendingIdleDiscard,
  pickNextDueIdleOrBudgetCandidate,
  pruneExpiredRevisitEpisodes,
  unindexIdleDiscardEpisode,
  type PendingIdleDiscard
} from './browser-page-idle-discard-policy'
import {
  getSystemPowerState,
  subscribeSystemPowerLifecycle
} from '../../power/system-power-lifecycle'

/** Clock injection keeps policy tests independent of wall time and shared clock heuristics. */
export function createBrowserPageIdleDiscard(sources: {
  now: () => number
  awake: () => boolean
  subscribe: (changed: () => void) => () => void
  memoryLevel: () => SystemMemoryLevel
  /** The app's periodic memory sample; urgent and moderate pressure freeing share it without a timer. */
  subscribeMemorySamples: (sample: () => void) => () => void
  hostComputerUseRemainingMs?: () => number
  budgetGraceMs?: () => number
  urgentHiddenMs?: () => number
  pressureIdleMs?: () => number
  revisitDecayMs?: () => number
}) {
  const hostComputerUseRemainingMs = sources.hostComputerUseRemainingMs ?? (() => 0)
  const budgetGraceMs = sources.budgetGraceMs ?? getEffectiveBudgetGraceMs
  const urgentHiddenMs = sources.urgentHiddenMs ?? getEffectiveUrgentHiddenMs
  const pressureIdleMs = sources.pressureIdleMs ?? getEffectivePressureIdleMs
  const revisitDecayMs = sources.revisitDecayMs ?? getEffectiveRevisitDecayMs
  const pages = new Map<string, IdleDiscardEpisode>()
  const deadlines = new BrowserGuestPriorityIndex<IdleDiscardEpisode>()
  const budget = new BrowserGuestPriorityIndex<IdleDiscardEpisode>()
  const revisitDecays = new BrowserGuestPriorityIndex<IdleDiscardEpisode>()
  const pending = new Map<number, PendingIdleDiscard>()
  let policy = readBrowserMemorySaverPolicy(null)
  let timer: ReturnType<typeof setTimeout> | undefined

  const urgent = createBrowserPageUrgentDiscard<IdleDiscardEpisode>({
    now: sources.now,
    memoryLevel: sources.memoryLevel,
    idleMs: () => policy.idleMs,
    urgentHiddenMs,
    pressureIdleMs,
    ready: () =>
      policy.enabled && sources.awake() && pending.size === 0 && hostComputerUseRemainingMs() <= 0,
    dispatch: (pageId, episode, reason) => {
      unindexIdleDiscardEpisode(indexes, pageId)
      dispatch(pageId, episode, reason)
      schedule()
    }
  })
  const indexes = { deadlines, budget, revisitDecays, urgent }

  const schedule = (): void => {
    clearTimeout(timer)
    timer = undefined
    if (!policy.enabled || !sources.awake() || pending.size >= 4) {
      return
    }
    const delay = computeNextIdleDiscardDelayMs({
      indexes,
      policy,
      now: sources.now,
      budgetGraceMs,
      hostComputerUseRemainingMs
    })
    if (delay !== null) {
      timer = setTimeout(pump, delay)
      timer.unref?.()
    }
  }

  const dispatch = (pageId: string, episode: IdleDiscardEpisode, reason: IdleDiscardReason) => {
    episode.consumed = true
    episode.inFlightReason = reason
    episode.attempt += 1
    pending.set(episode.guestId, { episode, retired: false })
    try {
      episode.send({
        browserPageId: pageId,
        webContentsId: episode.guestId,
        generation: episode.generation,
        visible: false,
        policyToken: {
          rendererId: episode.rendererId,
          generation: episode.generation,
          attempt: episode.attempt
        }
      })
    } catch {
      pending.delete(episode.guestId)
    }
  }

  const pump = (): void => {
    timer = undefined
    if (policy.enabled && sources.awake()) {
      const now = sources.now()
      pruneExpiredRevisitEpisodes(indexes, now, revisitDecayMs())
      if (hostComputerUseRemainingMs() <= 0) {
        const graceMs = budgetGraceMs()
        for (let count = 0; count < 4 && pending.size < 4; count++) {
          const next = pickNextDueIdleOrBudgetCandidate(indexes, policy, now, graceMs)
          if (!next) {
            break
          }
          unindexIdleDiscardEpisode(indexes, next.pageId)
          dispatch(next.pageId, next.episode, next.reason)
        }
      }
    }
    schedule()
  }

  const removeRequest = (episode: IdleDiscardEpisode): void => {
    const request = pending.get(episode.guestId)
    if (request?.episode === episode && !request.retired) {
      pending.delete(episode.guestId)
    }
  }

  const unsubscribe = sources.subscribe(schedule)
  const unsubscribeSamples = sources.subscribeMemorySamples(urgent.sample)

  return {
    report(
      report: BrowserGuestVisibilityReport,
      rendererId: number,
      send: IdleDiscardEpisode['send']
    ): boolean {
      const previous = pages.get(report.browserPageId)
      const pinned = report.pinned ?? previous?.pinned ?? false
      if (isStaleOrDuplicateReport(previous, report, rendererId, pinned)) {
        return false
      }
      if (previous) {
        removeRequest(previous)
      }
      const decayWindow = revisitDecayMs()
      const episode = buildReportedIdleDiscardEpisode({
        previous,
        report,
        rendererId,
        pinned,
        send,
        now: sources.now,
        revisitDecayMs: decayWindow
      })
      pages.set(report.browserPageId, episode)
      indexIdleDiscardEpisode(indexes, report.browserPageId, episode, decayWindow)
      schedule()
      return true
    },
    admit(pageId: string, guestId: number, token: BrowserGuestIdleDiscardToken): boolean {
      const episode = matchPendingIdleDiscard(pages, pending, pageId, guestId, token)
      if (
        !episode ||
        !episode.visibilityKnown ||
        episode.visible !== false ||
        episode.pinned ||
        episode.hiddenAt === null
      ) {
        return false
      }
      const decayWindow = revisitDecayMs()
      const due = isIdleDiscardEpisodeDue(episode, episode.hiddenAt, {
        now: sources.now(),
        policy,
        memoryLevel: sources.memoryLevel,
        budgetGraceMs: budgetGraceMs(),
        urgentHiddenMs: urgentHiddenMs(),
        pressureIdleMs: pressureIdleMs(),
        revisitDecayMs: decayWindow,
        waitingAndInFlightBudgetCount: budget.size + countInFlightBudgetDiscards(pending)
      })
      if (!policy.enabled || !sources.awake() || hostComputerUseRemainingMs() > 0 || !due) {
        removeRequest(episode)
        episode.consumed = false
        episode.inFlightReason = null
        indexIdleDiscardEpisode(indexes, pageId, episode, decayWindow)
        schedule()
        return false
      }
      return true
    },
    refuse(pageId: string, guestId: number, token: BrowserGuestIdleDiscardToken): void {
      const episode = matchPendingIdleDiscard(pages, pending, pageId, guestId, token)
      if (!episode) {
        return
      }
      removeRequest(episode)
      applyIdleDiscardRefusal(indexes, pageId, episode, revisitDecayMs())
      schedule()
    },
    retired(pageId: string, guestId: number): void {
      const episode = pages.get(pageId)
      if (episode) {
        unindexIdleDiscardEpisode(indexes, pageId)
        episode.consumed = true
        episode.inFlightReason = null
      }
      pending.set(guestId, { episode, retired: true })
      schedule()
    },
    destroyed(pageId: string, guestId: number): void {
      pending.delete(guestId)
      const episode = pages.get(pageId)
      if (episode?.guestId === guestId) {
        episode.visibilityKnown = false
        episode.inFlightReason = null
        unindexIdleDiscardEpisode(indexes, pageId)
      }
      schedule()
    },
    close(pageId: string): void {
      const episode = pages.get(pageId)
      if (episode) {
        removeRequest(episode)
      }
      pages.delete(pageId)
      unindexIdleDiscardEpisode(indexes, pageId)
      schedule()
    },
    isPagePinned: (pageId: string): boolean => pages.get(pageId)?.pinned === true,
    countHiddenLoadedPages(hiddenForMs: number, canFree: (pageId: string) => boolean): number {
      const now = sources.now()
      pruneExpiredRevisitEpisodes(indexes, now, revisitDecayMs())
      const cutoff = now - hiddenForMs
      let count = 0
      for (const [pageId, episode] of pages) {
        if (isWaitingHiddenEpisode(episode) && episode.hiddenAt <= cutoff && canFree(pageId)) {
          count += 1
        }
      }
      return count
    },
    configure(next: BrowserMemorySaverPolicy): void {
      policy = next
      schedule()
    },
    dispose(): void {
      unsubscribe()
      unsubscribeSamples()
      clearTimeout(timer)
      urgent.dispose()
      pages.clear()
      deadlines.clear()
      budget.clear()
      revisitDecays.clear()
      pending.clear()
    }
  }
}

let scheduler: ReturnType<typeof createBrowserPageIdleDiscard> | undefined
export function getBrowserPageIdleDiscard(): ReturnType<typeof createBrowserPageIdleDiscard> {
  if (!scheduler) {
    scheduler = createBrowserPageIdleDiscard({
      now: () => getSystemAwakeClock().now(),
      awake: () => getSystemPowerState() === 'awake',
      subscribe: (changed) => {
        getSystemAwakeClock()
        return subscribeSystemPowerLifecycle({ onSuspend: changed, onResume: changed })
      },
      memoryLevel: () => readSystemMemoryLevel(),
      subscribeMemorySamples: onHostMemorySample,
      hostComputerUseRemainingMs: () => getHostComputerUseGuardRemainingMs()
    })
    scheduler.configure(applyBrowserMemorySaverE2EPolicy(readBrowserMemorySaverPolicy(null)))
  }
  return scheduler
}
