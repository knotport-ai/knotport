import type {
  ProviderRateLimits,
  RateLimitWindow
} from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { ClaudeStatusLineRateLimits } from '../../../../shared/agent-usage/rate-limits/claude-statusline-rate-limits'
import type {
  ClaudeLiveUsageOrigin,
  ClaudeLiveUsageReport,
  ClaudeLiveUsageSessionReports,
  ClaudeLiveUsageWindowKind
} from './claude-live-usage-session-reports'
import {
  isSameClaudeUsageReset,
  isSameClaudeUsageWindow,
  isStaleClaudeUsageWindow,
  mapClaudeUsageWindow
} from './claude-usage-window'

/** Reads one post and keeps only the windows that may replace the displayed ones. */
export function acceptClaudeLiveUsage(
  sessionReports: ClaudeLiveUsageSessionReports,
  event: ClaudeStatusLineRateLimits,
  reportHome: string | null,
  previous: ProviderRateLimits | null,
  now: number
): { incoming: ClaudeLiveUsageReport; fresh: ClaudeLiveUsageReport } {
  // Pair paneKey with sessionId so a conversation resumed in two panes cannot interleave into a fake reset.
  const reporterKey = event.sessionId
    ? event.paneKey
      ? JSON.stringify([event.paneKey, event.sessionId])
      : event.sessionId
    : null
  const incoming = {
    session: mapClaudeUsageWindow(event.fiveHour ?? undefined, 300),
    weekly: mapClaudeUsageWindow(event.sevenDay ?? undefined, 10080)
  }
  const origin: ClaudeLiveUsageOrigin = {
    paneKey: event.paneKey ?? null,
    notBefore: typeof event.maxAgeMs === 'number' ? now - event.maxAgeMs : null
  }
  const obtainedAfter = sessionReports.obtainedAfter(reporterKey, reportHome, incoming, origin)

  // An idle session's older snapshot must not roll back newer account usage, while a reading proven to
  // be newer replaces it even when lower: the user redeemed a reset outside the sessions seen here.
  const keepIfNewer = (kind: ClaudeLiveUsageWindowKind): RateLimitWindow | null => {
    const window = incoming[kind]
    const current = previous?.[kind]
    if (!window || (window.resetsAt !== null && window.resetsAt <= now)) {
      return null
    }
    const reset = sessionReports.recordReset(reporterKey, reportHome, kind, window, now)
    if (current && isSameClaudeUsageWindow(current, window)) {
      return current
    }
    if (
      current &&
      sessionReports.mayPredateReset(reporterKey, reportHome, kind, window, origin, now)
    ) {
      return null
    }
    if (
      current &&
      (isStaleClaudeUsageWindow(current, window, now) ||
        (window.resetsAt === null && window.usedPercent < current.usedPercent)) &&
      !(reset && isSameClaudeUsageReset(current.resetsAt, window.resetsAt))
    ) {
      // A rehydrated reading was last known when the earlier run observed it.
      const currentKnownAt =
        sessionReports.getFirstSeen(current) ??
        previous.usageMetadata?.claudeLastReading?.[kind]?.observedAt ??
        previous.updatedAt
      if (reporterKey === null || !sessionReports.isObtainedAfter(obtainedAfter, currentKnownAt)) {
        return null
      }
      sessionReports.recordDisplacedWindow(reporterKey, reportHome, kind, current, currentKnownAt)
    }
    sessionReports.markFirstSeen(window, now)
    return window
  }
  const fresh = { session: keepIfNewer('session'), weekly: keepIfNewer('weekly') }
  if (reporterKey !== null) {
    sessionReports.remember(reporterKey, reportHome, incoming, now, origin)
  }
  return { incoming, fresh }
}
