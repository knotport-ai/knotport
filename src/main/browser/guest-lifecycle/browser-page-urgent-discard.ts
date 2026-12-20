import { BrowserGuestPriorityIndex } from '../../../shared/browser/guest-lifecycle/browser-guest-priority-index'
import type { SystemMemoryLevel } from '../../memory/system-memory-pressure'

// Chromium's urgent discarding: under critical memory pressure, free the least recently seen page
// hidden at least 10 minutes, one per pressure check.
export const URGENT_HIDDEN_MS = 10 * 60_000

/** Pages to free under critical or moderate memory pressure, oldest hidden first. Owns no timer. */
export function createBrowserPageUrgentDiscard<T>(sources: {
  now: () => number
  memoryLevel: () => SystemMemoryLevel
  idleMs: () => number
  urgentHiddenMs: () => number
  pressureIdleMs: () => number
  /** Memory Saver on, the machine awake, no free request in flight, and host computer-use inactive. */
  ready: () => boolean
  dispatch: (pageId: string, entry: T, reason: 'urgent' | 'pressure') => void
}) {
  // Keyed by hiddenAt. Pages leave when dispatched; refused ones stay out for that pressure tier.
  const urgentCandidates = new BrowserGuestPriorityIndex<T>()
  const pressureCandidates = new BrowserGuestPriorityIndex<T>()
  return {
    setUrgent: (pageId: string, entry: T, hiddenAt: number): void =>
      urgentCandidates.set(pageId, entry, hiddenAt),
    deleteUrgent: (pageId: string): void => urgentCandidates.delete(pageId),
    setPressure: (pageId: string, entry: T, hiddenAt: number): void =>
      pressureCandidates.set(pageId, entry, hiddenAt),
    deletePressure: (pageId: string): void => pressureCandidates.delete(pageId),
    delete: (pageId: string): void => {
      urgentCandidates.delete(pageId)
      pressureCandidates.delete(pageId)
    },
    /** Runs on the app's existing memory sample tick; frees at most one page per call. */
    sample: (): void => {
      const nextUrgent = urgentCandidates.peek()
      const nextPressure = pressureCandidates.peek()
      if ((!nextUrgent && !nextPressure) || !sources.ready()) {
        return
      }
      const level = sources.memoryLevel()
      if (level === 'critical') {
        // The clock is read last: reading it keeps its heartbeat awake, which healthy memory must not.
        if (!nextUrgent || nextUrgent.key + sources.urgentHiddenMs() > sources.now()) {
          return
        }
        urgentCandidates.pop()
        pressureCandidates.delete(nextUrgent.pageId)
        sources.dispatch(nextUrgent.pageId, nextUrgent.entry, 'urgent')
        return
      }
      if (level === 'moderate') {
        const thresholdMs = Math.min(sources.idleMs(), sources.pressureIdleMs())
        if (
          !nextPressure ||
          !Number.isFinite(thresholdMs) ||
          nextPressure.key + thresholdMs > sources.now()
        ) {
          return
        }
        pressureCandidates.pop()
        urgentCandidates.delete(nextPressure.pageId)
        sources.dispatch(nextPressure.pageId, nextPressure.entry, 'pressure')
      }
    },
    dispose: (): void => {
      urgentCandidates.clear()
      pressureCandidates.clear()
    }
  }
}
