import type { BrowserGuestIdleDiscardRequest } from '../../../shared/browser/guest-lifecycle/browser-guest-discard-protection'

export const MAX_REVISITS_BEFORE_IDLE_HOLD = 15

export type IdleDiscardReason = 'idle' | 'budget' | 'pressure' | 'urgent'

/** One page's current visibility episode, as Memory Saver's scheduler tracks it. */
export type IdleDiscardEpisode = {
  rendererId: number
  guestId: number
  generation: number
  visible: boolean | null
  visibilityKnown: boolean
  pinned: boolean
  /** Awake-clock timestamps of recent false -> true revisits within the rolling decay window (capped at 16). */
  revisitTimes: number[]
  /** Awake-clock time the page went hidden; the deadline follows the live Memory Saver hours. */
  hiddenAt: number | null
  consumed: boolean
  /** Reason for the currently in-flight discard attempt, or null when idle. */
  inFlightReason: IdleDiscardReason | null
  /** Refused an urgent free this hidden episode; it still gets its normal Memory Saver attempt. */
  urgentRefused: boolean
  /** Refused a budget free this hidden episode; it still gets its normal idle/pressure attempts. */
  budgetRefused: boolean
  /** Refused a moderate-pressure free this hidden episode; it still gets its normal idle/urgent attempts. */
  pressureRefused: boolean
  /** Counts the requests sent this visibility episode; each request's token carries its number. */
  attempt: number
  send: (request: BrowserGuestIdleDiscardRequest) => void
}

/** Drops revisit timestamps outside the rolling awake decay window and caps the ring at 16. */
export function pruneRevisitTimes(
  revisitTimes: readonly number[],
  now: number,
  decayMs: number
): number[] {
  const cutoff = now - decayMs
  const kept = revisitTimes.filter((timestamp) => timestamp > cutoff)
  return kept.length > MAX_REVISITS_BEFORE_IDLE_HOLD + 1
    ? kept.slice(-(MAX_REVISITS_BEFORE_IDLE_HOLD + 1))
    : kept
}

/** Awake time when an episode's revisit hold expires, or null if not currently held by revisits. */
export function nextRevisitDecayAt(episode: IdleDiscardEpisode, decayMs: number): number | null {
  if (episode.revisitTimes.length <= MAX_REVISITS_BEFORE_IDLE_HOLD) {
    return null
  }
  const oldest = episode.revisitTimes[0]
  return oldest === undefined ? null : oldest + decayMs
}

/** Hidden, unpinned, not yet sent or freed this episode; ignores revisit cap for critical pressure. */
export function isUrgentWaitingHiddenEpisode(
  episode: IdleDiscardEpisode
): episode is IdleDiscardEpisode & { hiddenAt: number } {
  return (
    episode.visibilityKnown &&
    episode.visible === false &&
    !episode.pinned &&
    !episode.consumed &&
    episode.hiddenAt !== null
  )
}

/** Hidden, unpinned, not yet sent or freed this episode, and not revisited too often recently. */
export function isWaitingHiddenEpisode(
  episode: IdleDiscardEpisode
): episode is IdleDiscardEpisode & { hiddenAt: number } {
  return (
    isUrgentWaitingHiddenEpisode(episode) &&
    episode.revisitTimes.length <= MAX_REVISITS_BEFORE_IDLE_HOLD
  )
}
