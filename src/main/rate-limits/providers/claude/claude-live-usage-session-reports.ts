import type { RateLimitWindow } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { isSameClaudeUsageReset, isSameClaudeUsageWindow } from './claude-usage-window'

export type ClaudeLiveUsageWindowKind = 'session' | 'weekly'

export type ClaudeLiveUsageReport = Record<ClaudeLiveUsageWindowKind, RateLimitWindow | null>

/** What a post says about when its reading was obtained. */
export type ClaudeLiveUsageOrigin = {
  paneKey: string | null
  /** The reading cannot be older than this; null when the post does not bound its age. */
  notBefore: number | null
}

const UNKNOWN_ORIGIN: ClaudeLiveUsageOrigin = { paneKey: null, notBefore: null }

// `usageKnownAt`: when the account was last known to still hold its pre-reset usage.
type ResetWindow = { resetsAt: number; usageKnownAt: number; adoptedBy: Set<string> }

type SessionReport = ClaudeLiveUsageReport & {
  configDir: string | null
  paneKey: string | null
  reportedAt: number
  /** The latest time this reading is proven to have been obtained after; null when unknown. */
  obtainedAfter: number | null
}

// Overlapping turns can deliver readings out of order within seconds, so times this close stay unordered.
const CLAUDE_READING_ORDER_MARGIN_MS = 5 * 1000

function resetWindowKey(configDir: string | null, kind: ClaudeLiveUsageWindowKind): string {
  return JSON.stringify([configDir, kind])
}

// Bounds memory to recently posting sessions; an evicted one needs one more post before changes count.
const MAX_TRACKED_CLAUDE_SESSIONS = 64

function repeatsReport(last: ClaudeLiveUsageReport, incoming: ClaudeLiveUsageReport): boolean {
  return (['session', 'weekly'] as const).every(
    (kind) => !incoming[kind] || isSameClaudeUsageWindow(last[kind], incoming[kind])
  )
}

// A session learns quota only from its own API responses, so its reports are ordered while sessions' are
// ordered only when one reading is proven to have been obtained after another was already known.
export class ClaudeLiveUsageSessionReports {
  private readonly lastBySession = new Map<string, SessionReport>()
  // Keyed by account and window kind; each account keeps its reset until that window ends.
  private readonly resetByWindow = new Map<string, ResetWindow>()
  // Repeats confirm nothing new, so a displayed window keeps the time it was first seen.
  private readonly firstSeenAt = new WeakMap<RateLimitWindow, number>()

  private pruneExpiredResets(now: number): void {
    for (const [key, reset] of this.resetByWindow) {
      if (reset.resetsAt <= now) {
        this.resetByWindow.delete(key)
      }
    }
  }

  private lastReport(sessionId: string | null, configDir: string | null): SessionReport | null {
    const last = sessionId === null ? undefined : this.lastBySession.get(sessionId)
    return last?.configDir === configDir ? last : null
  }

  // `/clear` starts a new session id inside a process that still holds the previous reading.
  private findRepeatedInPane(
    paneKey: string | null,
    configDir: string | null,
    repeats: (last: SessionReport) => boolean
  ): SessionReport | null {
    if (paneKey !== null) {
      for (const last of this.lastBySession.values()) {
        if (last.paneKey === paneKey && last.configDir === configDir && repeats(last)) {
          return last
        }
      }
    }
    return null
  }

  isUnchanged(
    sessionId: string | null,
    configDir: string | null,
    kind: ClaudeLiveUsageWindowKind,
    incoming: RateLimitWindow,
    paneKey: string | null = null
  ): boolean {
    const repeats = (last: SessionReport): boolean => isSameClaudeUsageWindow(last[kind], incoming)
    const last = this.lastReport(sessionId, configDir)
    return last
      ? repeats(last)
      : sessionId !== null && this.findRepeatedInPane(paneKey, configDir, repeats) !== null
  }

  markFirstSeen(window: RateLimitWindow, now: number): void {
    this.firstSeenAt.set(window, now)
  }

  getFirstSeen(window: RateLimitWindow): number | undefined {
    return this.firstSeenAt.get(window)
  }

  // Both windows come from one API response, so a change in either proves the whole report is new.
  obtainedAfter(
    sessionId: string | null,
    configDir: string | null,
    incoming: ClaudeLiveUsageReport,
    origin: ClaudeLiveUsageOrigin
  ): number | null {
    if (sessionId === null) {
      return null
    }
    const last = this.lastReport(sessionId, configDir)
    if (last && !repeatsReport(last, incoming)) {
      return Math.max(last.reportedAt, origin.notBefore ?? 0)
    }
    const repeated =
      last ??
      this.findRepeatedInPane(origin.paneKey, configDir, (report) =>
        repeatsReport(report, incoming)
      )
    return repeated ? repeated.obtainedAfter : origin.notBefore
  }

  isObtainedAfter(obtainedAfter: number | null, knownAt: number): boolean {
    return obtainedAfter !== null && obtainedAfter > knownAt + CLAUDE_READING_ORDER_MARGIN_MS
  }

  // Usage only grows within a window, so a session's own drop is a redeemed reset.
  // Other sessions dropping to it later are adopting that reset, not redeeming another.
  recordReset(
    sessionId: string | null,
    configDir: string | null,
    kind: ClaudeLiveUsageWindowKind,
    incoming: RateLimitWindow,
    now: number = Date.now()
  ): boolean {
    this.pruneExpiredResets(now)
    const last = this.lastReport(sessionId, configDir)
    const previous = last?.[kind]
    if (
      sessionId === null ||
      !last ||
      !previous ||
      previous.resetsAt === null ||
      incoming.resetsAt === null ||
      !isSameClaudeUsageReset(previous.resetsAt, incoming.resetsAt) ||
      incoming.usedPercent >= previous.usedPercent
    ) {
      return false
    }
    const key = resetWindowKey(configDir, kind)
    const recorded = this.resetByWindow.get(key)
    if (
      recorded &&
      isSameClaudeUsageReset(recorded.resetsAt, incoming.resetsAt) &&
      !recorded.adoptedBy.has(sessionId)
    ) {
      recorded.adoptedBy.add(sessionId)
      for (const oldest of recorded.adoptedBy) {
        if (recorded.adoptedBy.size <= MAX_TRACKED_CLAUDE_SESSIONS) {
          break
        }
        recorded.adoptedBy.delete(oldest)
      }
      return false
    }
    this.openReset(key, {
      resetsAt: incoming.resetsAt,
      usageKnownAt: last.reportedAt,
      adoptedBy: new Set([sessionId])
    })
    return true
  }

  // A provably newer reading below the displayed one is a reset redeemed outside the sessions seen here.
  recordDisplacedWindow(
    sessionId: string,
    configDir: string | null,
    kind: ClaudeLiveUsageWindowKind,
    displaced: RateLimitWindow,
    usageKnownAt: number
  ): void {
    if (displaced.resetsAt !== null) {
      this.openReset(resetWindowKey(configDir, kind), {
        resetsAt: displaced.resetsAt,
        usageKnownAt,
        adoptedBy: new Set([sessionId])
      })
    }
  }

  private openReset(key: string, reset: ResetWindow): void {
    this.resetByWindow.delete(key)
    this.resetByWindow.set(key, reset)
    for (const oldest of this.resetByWindow.keys()) {
      if (this.resetByWindow.size <= MAX_TRACKED_CLAUDE_SESSIONS) {
        break
      }
      this.resetByWindow.delete(oldest)
    }
  }

  remember(
    sessionId: string,
    configDir: string | null,
    report: ClaudeLiveUsageReport,
    now: number = Date.now(),
    origin: ClaudeLiveUsageOrigin = UNKNOWN_ORIGIN
  ): void {
    this.pruneExpiredResets(now)
    const kept = this.lastReport(sessionId, configDir)
    const obtainedAfter = this.obtainedAfter(sessionId, configDir, report, origin)
    this.lastBySession.delete(sessionId)
    this.lastBySession.set(sessionId, {
      configDir,
      paneKey: origin.paneKey,
      reportedAt: now,
      obtainedAfter,
      // Partial posts omit a window without retracting the session's last report for it.
      session: report.session ?? kept?.session ?? null,
      weekly: report.weekly ?? kept?.weekly ?? null
    })
    for (const oldest of this.lastBySession.keys()) {
      if (this.lastBySession.size <= MAX_TRACKED_CLAUDE_SESSIONS) {
        break
      }
      this.lastBySession.delete(oldest)
      for (const reset of this.resetByWindow.values()) {
        reset.adoptedBy.delete(oldest)
      }
    }
  }

  private findReset(
    configDir: string | null,
    kind: ClaudeLiveUsageWindowKind,
    incoming: RateLimitWindow,
    now: number
  ): ResetWindow | null {
    const key = resetWindowKey(configDir, kind)
    const reset = this.resetByWindow.get(key)
    if (!reset) {
      return null
    }
    if (reset.resetsAt <= now) {
      this.resetByWindow.delete(key)
      return null
    }
    return isSameClaudeUsageReset(reset.resetsAt, incoming.resetsAt) ? reset : null
  }

  // After a reset, idle sessions still hold the pre-reset value for the same window. One first heard from
  // now (a pane that outlived a Knotport restart) proves nothing newer until its reading changes.
  mayPredateReset(
    sessionId: string | null,
    configDir: string | null,
    kind: ClaudeLiveUsageWindowKind,
    incoming: RateLimitWindow,
    origin: ClaudeLiveUsageOrigin,
    now: number
  ): boolean {
    const reset = this.findReset(configDir, kind, incoming, now)
    if (!reset) {
      return false
    }
    if (this.isUnchanged(sessionId, configDir, kind, incoming, origin.paneKey)) {
      return true
    }
    return (
      sessionId !== null &&
      origin.notBefore !== null &&
      this.lastReport(sessionId, configDir) === null &&
      !this.isObtainedAfter(origin.notBefore, reset.usageKnownAt)
    )
  }

  getTrackedCounts(): { sessions: number; resetWindows: number; maxResetAdopters: number } {
    let maxResetAdopters = 0
    for (const reset of this.resetByWindow.values()) {
      if (reset.adoptedBy.size > maxResetAdopters) {
        maxResetAdopters = reset.adoptedBy.size
      }
    }
    return {
      sessions: this.lastBySession.size,
      resetWindows: this.resetByWindow.size,
      maxResetAdopters
    }
  }
}
