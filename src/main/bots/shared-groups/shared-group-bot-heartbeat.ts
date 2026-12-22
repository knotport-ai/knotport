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
  stop: () => void
}

export function createRunHeartbeatController(args: {
  runId: string
  leaseToken: string
  withAuth: WithSyncAuth
  heartbeatAgentRun: RunHeartbeatFn
  isActive: () => boolean
  onCanceled: () => Promise<void>
  /** The server gave the run away, so nothing written under this lease can be posted. */
  onLeaseLost?: () => Promise<void>
  /** The run as the server has it now, which may carry more than when it was claimed. */
  onRunUpdated?: (run: ClaimedAgentRunSnapshot) => void
  heartbeatIntervalMs?: number
  stepThrottleMs?: number
  now?: () => number
}): RunHeartbeatController {
  const now = args.now ?? Date.now
  const heartbeatMs = args.heartbeatIntervalMs ?? LEASE_HEARTBEAT_MS
  const stepThrottleMs = args.stepThrottleMs ?? STEP_HEARTBEAT_MIN_INTERVAL_MS

  let currentLabel: AllowedStepLabel = 'Reading conversation'
  let lastSentAt = 0
  let pendingLabel: AllowedStepLabel | null = null
  let keepaliveTimer: ReturnType<typeof setTimeout> | null = null
  let stepTimer: ReturnType<typeof setTimeout> | null = null

  const clearTimers = (): void => {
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
    if (!args.isActive() || !isSafeStepLabel(label)) {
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
      if (error instanceof ChatRequestError && error.errorCode === 'RUN_CANCELED') {
        await args.onCanceled()
      } else if (error instanceof ChatRequestError && error.errorCode === 'INVALID_RUN_LEASE') {
        await args.onLeaseLost?.()
      }
    }
  }

  const scheduleKeepalive = (): void => {
    if (!args.isActive()) {
      return
    }
    if (keepaliveTimer) {
      clearTimeout(keepaliveTimer)
    }
    keepaliveTimer = setTimeout(() => {
      keepaliveTimer = null
      void send(currentLabel).finally(scheduleKeepalive)
    }, heartbeatMs)
    keepaliveTimer.unref?.()
  }

  const pushLabel = (label: AllowedStepLabel): void => {
    if (!args.isActive() || label === currentLabel) {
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
      await send(currentLabel)
      scheduleKeepalive()
    },
    pushEvent: (event) => pushLabel(sanitizeStepLabel(event)),
    pushLabel,
    stop: clearTimers
  }
}
