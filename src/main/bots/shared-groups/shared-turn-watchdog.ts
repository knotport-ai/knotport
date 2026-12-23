// Bounds one shared-conversation turn: an agent that never starts, an owner who never answers and a
// turn that never ends all settle it. Its limits are the server's own for a run.
import { SharedTurnFailureError } from './shared-turn-failure'

/** How long nothing may happen before the turn is given up on as never started. */
export const TURN_START_TIMEOUT_MS = 60_000
export const TURN_WORK_DEADLINE_MS = 30 * 60_000
export const TURN_APPROVAL_DEADLINE_MS = 30 * 60_000
export const TURN_TOTAL_DEADLINE_MS = 60 * 60_000
export const TURN_WATCH_INTERVAL_MS = 5_000

/** What the session shows at one look: a turn or prompt of any message counts as busy. */
export type SharedTurnSighting = { busy: boolean; awaitingOwner: boolean }

export type SharedTurnWatchdog = {
  /** The session did something on the turn's behalf. */
  noteActivity: () => void
  stop: () => void
}

export function startSharedTurnWatchdog(args: {
  look: () => SharedTurnSighting
  /** Whether the message is known to have reached a turn, which then stalled rather than never began. */
  started: () => boolean
  /** Reads what became of the message; run at each look that finds the session idle. */
  onIdle: () => void
  onExpired: (error: SharedTurnFailureError) => void
  now?: () => number
}): SharedTurnWatchdog {
  const now = args.now ?? Date.now
  const startedAt = now()
  let activeAt = startedAt
  let awaitingOwner = false
  let phaseEndsAt = startedAt + TURN_WORK_DEADLINE_MS
  let lookedAt = startedAt

  const expiry = (at: number): SharedTurnFailureError | null => {
    if (at - activeAt >= TURN_START_TIMEOUT_MS) {
      return new SharedTurnFailureError(args.started() ? 'turn_stalled' : 'start_timeout')
    }
    if (at >= phaseEndsAt) {
      return new SharedTurnFailureError(awaitingOwner ? 'approval_timeout' : 'max_run_age_exceeded')
    }
    return at - startedAt >= TURN_TOTAL_DEADLINE_MS
      ? new SharedTurnFailureError('max_run_age_exceeded')
      : null
  }

  const timer = setInterval(() => {
    const at = now()
    const seen = args.look()
    // Time the computer slept through is not time the agent had.
    if (seen.busy || at - lookedAt > TURN_START_TIMEOUT_MS / 2) {
      activeAt = at
    }
    lookedAt = at
    if (seen.awaitingOwner !== awaitingOwner) {
      awaitingOwner = seen.awaitingOwner
      phaseEndsAt = at + (awaitingOwner ? TURN_APPROVAL_DEADLINE_MS : TURN_WORK_DEADLINE_MS)
    }
    const expired = expiry(at)
    if (expired) {
      clearInterval(timer)
      args.onExpired(expired)
    } else if (!seen.busy) {
      args.onIdle()
    }
  }, TURN_WATCH_INTERVAL_MS)
  timer.unref?.()

  return {
    noteActivity: () => {
      activeAt = now()
    },
    stop: () => clearInterval(timer)
  }
}
