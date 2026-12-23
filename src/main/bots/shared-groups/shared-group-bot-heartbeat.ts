// Throttled sanitized `step_label` heartbeat streamer for a claimed Phase 5a agent run lease.
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { WithSyncAuth } from '../../people/people-service'
import type { SyncAuth } from '../../people/people-sync-client'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import {
  isSafeStepLabel,
  sanitizeStepLabel,
  type AllowedStepLabel,
  type StepEventInput
} from './step-label-sanitizer'

export const LEASE_HEARTBEAT_MS = 15_000
export const STEP_HEARTBEAT_MIN_INTERVAL_MS = 1_500
/** How long a run may show no progress before its lease is let go. Longer than any single step that
 *  reports nothing while it runs, such as a discussion's consultation of another bot. */
export const RUN_STALL_MS = 5 * 60_000

/** The server reads this exact step as the owner's time, not the bot's. */
const OWNER_WAIT_LABEL: AllowedStepLabel = 'Waiting for owner approval'

export type RunHeartbeatFn = (
  auth: SyncAuth,
  args: {
    runId: string
    leaseToken: string
    state?: 'working' | 'claimed'
    stepLabel?: string | null
  }
) => Promise<ClaimedAgentRunSnapshot>

export type RunHeartbeatController = {
  start: (initialLabel?: AllowedStepLabel) => Promise<void>
  pushEvent: (event: StepEventInput) => void
  pushLabel: (label: AllowedStepLabel) => void
  /** The turn is still being worked on, though its step has not changed. */
  noteProgress: () => void
  stop: () => void
}

export function createRunHeartbeatController(args: {
  runId: string
  leaseToken: string
  withAuth: WithSyncAuth
  heartbeatAgentRun: RunHeartbeatFn
  isActive: () => boolean
  /** The run ended without this computer; the code says why when the server itself ended it. */
  onCanceled: (failureCode: string | null) => Promise<void>
  /** The server gave the run away, so nothing written under this lease can be posted. */
  onLeaseLost: () => Promise<void>
  /** Nothing has happened for too long: the lease is no longer renewed. */
  onStalled: () => void
  /** The run as the server has it now, which may carry more than when it was claimed. */
  onRunUpdated?: (run: ClaimedAgentRunSnapshot) => void
  heartbeatIntervalMs?: number
  stepThrottleMs?: number
  stallMs?: number
  now?: () => number
}): RunHeartbeatController {
  const now = args.now ?? Date.now
  const heartbeatMs = args.heartbeatIntervalMs ?? LEASE_HEARTBEAT_MS
  const stepThrottleMs = args.stepThrottleMs ?? STEP_HEARTBEAT_MIN_INTERVAL_MS

  const stallMs = args.stallMs ?? RUN_STALL_MS

  let currentLabel: AllowedStepLabel = 'Reading conversation'
  let stopped = false
  let progressAt = now()
  let lastSentAt = 0
  let pendingLabel: AllowedStepLabel | null = null
  let keepaliveTimer: ReturnType<typeof setTimeout> | null = null
  let stepTimer: ReturnType<typeof setTimeout> | null = null

  const isLive = (): boolean => !stopped && args.isActive()

  const stop = (): void => {
    stopped = true
    if (keepaliveTimer) {
      clearTimeout(keepaliveTimer)
      keepaliveTimer = null
    }
    if (stepTimer) {
      clearTimeout(stepTimer)
      stepTimer = null
    }
  }

  const send = async (label: AllowedStepLabel): Promise<void> => {
    if (!isLive() || !isSafeStepLabel(label)) {
      return
    }
    lastSentAt = now()
    pendingLabel = null
    try {
      const sent = await args.withAuth((auth) =>
        args.heartbeatAgentRun(auth, {
          runId: args.runId,
          leaseToken: args.leaseToken,
          state: 'working',
          stepLabel: label
        })
      )
      if (sent.status === 'ok') {
        args.onRunUpdated?.(sent.value)
      }
    } catch (error) {
      if (stopped || !(error instanceof ChatRequestError)) {
        return
      }
      if (error.errorCode === 'RUN_CANCELED') {
        stop()
        await args.onCanceled(error.failureCode ?? null)
      } else if (error.errorCode === 'INVALID_RUN_LEASE') {
        stop()
        await args.onLeaseLost()
      } else if (error.errorCode === 'RUN_ALREADY_SETTLED') {
        stop()
      }
    }
  }

  const scheduleKeepalive = (): void => {
    if (!isLive()) {
      return
    }
    if (keepaliveTimer) {
      clearTimeout(keepaliveTimer)
    }
    keepaliveTimer = setTimeout(() => {
      keepaliveTimer = null
      if (currentLabel !== OWNER_WAIT_LABEL && now() - progressAt >= stallMs) {
        if (isLive()) {
          stop()
          args.onStalled()
        }
        return
      }
      void send(currentLabel).finally(scheduleKeepalive)
    }, heartbeatMs)
    keepaliveTimer.unref?.()
  }

  const pushLabel = (label: AllowedStepLabel): void => {
    progressAt = now()
    if (!isLive() || label === currentLabel) {
      return
    }
    currentLabel = label
    const elapsed = now() - lastSentAt
    if (elapsed >= stepThrottleMs) {
      if (stepTimer) {
        clearTimeout(stepTimer)
        stepTimer = null
      }
      void send(label)
      return
    }
    pendingLabel = label
    if (!stepTimer) {
      const waitMs = Math.max(1, stepThrottleMs - elapsed)
      stepTimer = setTimeout(() => {
        stepTimer = null
        const next = pendingLabel
        pendingLabel = null
        if (next) {
          void send(next)
        }
      }, waitMs)
      stepTimer.unref?.()
    }
  }

  return {
    start: async (initialLabel = 'Reading conversation') => {
      currentLabel = initialLabel
      progressAt = now()
      await send(currentLabel)
      scheduleKeepalive()
    },
    pushEvent: (event) => pushLabel(sanitizeStepLabel(event)),
    pushLabel,
    noteProgress: () => {
      progressAt = now()
    },
    stop
  }
}
