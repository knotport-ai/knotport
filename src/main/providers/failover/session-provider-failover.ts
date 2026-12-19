import { moveWithWorkerCapacity } from './worker-provider-move'
import { withBotFailoverReservation } from './bot-failover-reservation'
// Moves a chat whose agent hit a usage limit or kept throttling onto the next available agent, with its
// conversation, and continues it there. Bots' chats and orchestration workers both come through here.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { isAutoSwitchProviderOnLimitEnabled } from '../../../shared/settings/auto-switch-provider-on-limit'
import {
  botProviderDisplayName,
  formatProviderFailoverNotice,
  type BotTurnFailureVerdict,
  type ProviderFailoverCause
} from '../../../shared/bots/provider-failover'
import { formatUsageLimitResetClock } from '../../../shared/agent-session/failures/agent-session-usage-limit'
import type { ChatRequestError } from '../../runtime/orchestration/workers/turn-stops/chat-worker-error-words'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { readReadyBotAgents } from '../../bots/bot-provider-failover'
import { chooseFailoverSetup } from './failover-setup-choice'
import {
  classifyBotTurnFailureEvidence,
  TRANSIENT_RETRIES_BEFORE_SWITCH,
  TRANSIENT_RETRY_DELAY_MS
} from './bot-turn-failure-classification'
import { throttleBackoffMs, THROTTLE_RETRIES_BEFORE_SWITCH } from './provider-limit-classification'
import { providerLimitLedger } from './provider-limit-ledger'
import {
  continueSession,
  exhaustedNotice,
  moveRefusedNotice,
  moveSession,
  writeFailoverNote,
  type FailoverHost
} from './session-failover-actions'

export const FAILOVER_CONTINUE_TEXT = 'Continue where you left off.'

export type SessionFailoverRole =
  | { kind: 'bot'; bot: Bot }
  | { kind: 'worker'; dispatchIds: readonly string[] }

export type SessionFailoverOutcome =
  | { kind: 'not-a-limit' }
  /** The owner turned failover off: the failure stands as it was. */
  | { kind: 'off'; verdict: BotTurnFailureVerdict }
  | { kind: 'retrying'; agent: string; attempt: number; retryAt: number; notice: string }
  | { kind: 'switched'; from: string; to: BotAgent; cause: ProviderFailoverCause; notice: string }
  /** No agent could take over; the chat says so with the reset time. */
  | { kind: 'exhausted'; agent: string; resetsAt?: number; notice: string }

/** A limit this long after the chat's last one starts a new chain: agents tried then may have room. */
const FAILOVER_CHAIN_MS = 30 * 60_000

type SessionFailoverInput = {
  agent?: string
  sessionId: string
  failureId: string
  error: ChatRequestError
  refusedText?: string
  /** What a failed turn was answering, told to the next agent with the continue. */
  answeringText?: string
  role: SessionFailoverRole
}

type SessionState = {
  lastFailureAt: number
  tried: Set<string>
  throttleAttempts: number
  transientAttempts: number
  /** The agent failover last moved this chat to: its failed start moves the chat on again. */
  movedTo?: string
  outcomes: Map<string, Promise<SessionFailoverOutcome>>
  retry?: ReturnType<typeof setTimeout>
}

const sessions = new Map<string, SessionState>()

function stateOf(sessionId: string, now: number): SessionState {
  let state = sessions.get(sessionId)
  if (!state || (state.retry === undefined && now - state.lastFailureAt > FAILOVER_CHAIN_MS)) {
    state = {
      lastFailureAt: now,
      tried: new Set(),
      throttleAttempts: 0,
      transientAttempts: 0,
      outcomes: new Map()
    }
    sessions.set(sessionId, state)
  }
  return state
}

/** A turn ran on the chat's agent: its throttling is over and a later limit starts afresh. */
export function noteSessionTurnSucceeded(sessionId: string, agent?: string): void {
  const state = sessions.get(sessionId)
  if (state) {
    clearTimeout(state.retry)
    sessions.delete(sessionId)
  }
  if (agent) {
    providerLimitLedger.succeeded(agent)
  }
}

/** Failover is moving this chat or retrying it, so its failed request is not its last word. */
export function isSessionFailingOver(sessionId: string): boolean {
  const state = sessions.get(sessionId)
  return state !== undefined && (state.retry !== undefined || state.movedTo !== undefined)
}

/** One failed request of a chat, read as a provider limit and acted on once however often it is
 *  reported. `refusedText` is the message a refused send carried, resent on the new agent. */
export function failOverLimitedSession(
  runtime: KnotportRuntimeService,
  host: FailoverHost,
  input: SessionFailoverInput
): Promise<SessionFailoverOutcome> {
  const state = stateOf(input.sessionId, Date.now())
  const seen = state.outcomes.get(input.failureId)
  if (seen) {
    return seen
  }
  state.lastFailureAt = Date.now()
  const run = (operationId?: string) => decide(runtime, host, state, input, operationId)
  const moving =
    input.role.kind === 'bot' && !input.refusedText
      ? withBotFailoverReservation(input.sessionId, input.role.bot.id, input.failureId, run)
      : run()
  const outcome = moving.catch((error: unknown) => {
    console.warn('[provider-failover] failover failed', input.sessionId, error)
    return { kind: 'not-a-limit' } as const
  })
  state.outcomes.set(input.failureId, outcome)
  return outcome
}

async function decide(
  runtime: KnotportRuntimeService,
  host: FailoverHost,
  state: SessionState,
  input: SessionFailoverInput,
  operationId?: string
): Promise<SessionFailoverOutcome> {
  const record = host.deps.store.getRecord(input.sessionId)
  if (!record) {
    return { kind: 'not-a-limit' }
  }
  const agent = input.agent ?? record.provider
  const now = Date.now()
  const { error } = input
  const verdict = classifyBotTurnFailureEvidence(
    {
      failureKind: error.kind,
      text: error.text,
      detail: error.detail,
      status: error.status,
      resetsAt: error.resetsAt
    },
    now
  )
  if (!verdict) {
    return { kind: 'not-a-limit' }
  }
  const startFailed = verdict.kind === 'start-failed' || verdict.kind === 'auth'
  if (startFailed) {
    providerLimitLedger.record(agent, 'start-failed')
  }
  if (verdict.kind === 'quota') {
    providerLimitLedger.record(agent, 'quota', verdict.resetsAt)
  }
  if (verdict.kind === 'throttle') {
    providerLimitLedger.record(agent, 'throttle')
  }
  if (record.provider !== agent) {
    return { kind: 'not-a-limit' }
  }
  // A worker keeps the narrower reading: a start that failed moves it only when failover itself
  // just moved it onto that agent, and an outage ends its turn as it did. A bot's chat moves off
  // any agent that cannot start, must sign in again, or stays unavailable through a retry.
  if (
    input.role.kind === 'worker' &&
    (verdict.kind === 'transient' || (startFailed && state.movedTo !== agent))
  ) {
    return { kind: 'not-a-limit' }
  }
  if (!isAutoSwitchProviderOnLimitEnabled(runtime.requireStore().getSettings())) {
    return { kind: 'off', verdict }
  }
  if (verdict.kind === 'throttle') {
    state.throttleAttempts += 1
    if (state.throttleAttempts <= THROTTLE_RETRIES_BEFORE_SWITCH) {
      return retryLater(host, state, input, agent, throttleRetry(agent, state.throttleAttempts))
    }
  }
  if (verdict.kind === 'transient') {
    state.transientAttempts += 1
    if (state.transientAttempts <= TRANSIENT_RETRIES_BEFORE_SWITCH) {
      return retryLater(host, state, input, agent, transientRetry(agent, state.transientAttempts))
    }
    providerLimitLedger.record(agent, 'transient')
  }
  const cause: ProviderFailoverCause = verdict.kind
  state.tried.add(agent)
  const [readyAgents, rateLimits] = await Promise.all([
    readReadyBotAgents(runtime).catch(() => []),
    runtime
      .getUsageRateLimits?.()
      ?.getState()
      .catch(() => null)
  ])
  if (host.deps.store.getRecord(input.sessionId)?.provider !== agent) {
    return { kind: 'not-a-limit' }
  }
  const choice = chooseFailoverSetup(input.role.kind === 'bot' ? input.role.bot : null, {
    currentAgent: agent,
    readyAgents,
    rateLimits,
    unavailable: providerLimitLedger.unavailableAgents(),
    tried: state.tried,
    now
  })
  const target = choice?.agent ?? null
  const resetsAt = providerLimitLedger.get(agent)?.resetsAt
  if (!target) {
    const notice = exhaustedNotice(agent, cause, resetsAt, now)
    await writeFailoverNote(
      host,
      input.sessionId,
      `provider-failover-exhausted:${input.failureId}`,
      notice,
      'warning'
    )
    sessions.delete(input.sessionId)
    return { kind: 'exhausted', agent, ...(resetsAt !== undefined ? { resetsAt } : {}), notice }
  }
  const resetsWhen =
    cause === 'quota' && resetsAt !== undefined
      ? formatUsageLimitResetClock(resetsAt, now, undefined, { short: true })
      : undefined
  const notice = formatProviderFailoverNotice(agent, target, cause, resetsWhen)
  const move = input.role.kind === 'worker' ? moveWithWorkerCapacity : moveSession
  const moved = await move(runtime, host, input, agent, target, notice, choice?.launch)
  if ('retired' in moved) {
    return { kind: 'not-a-limit' }
  }
  if (!moved.moved) {
    const refused = moveRefusedNotice(agent, target, cause, moved, resetsAt, now)
    await writeFailoverNote(
      host,
      input.sessionId,
      `provider-failover-exhausted:${input.failureId}`,
      refused,
      'warning'
    )
    if (!moved.staged) {
      return { kind: 'exhausted', agent, notice: refused }
    }
  }
  state.movedTo = target
  state.throttleAttempts = 0
  state.transientAttempts = 0
  await continueSession(host, input.sessionId, continuationText(input), operationId)
  return { kind: 'switched', from: agent, to: target, cause, notice }
}

type RetryPlan = { delayMs: number; attempt: number; notice: string }

function throttleRetry(agent: string, attempt: number): RetryPlan {
  const delayMs = throttleBackoffMs(attempt)
  const name = botProviderDisplayName(agent)
  return {
    delayMs,
    attempt,
    notice: `${name} is rate limiting requests. Knotport tries again in ${Math.round(delayMs / 1000)} s, and moves this chat to another agent if it keeps happening.`
  }
}

function transientRetry(agent: string, attempt: number): RetryPlan {
  const name = botProviderDisplayName(agent)
  return {
    delayMs: TRANSIENT_RETRY_DELAY_MS,
    attempt,
    notice: `${name} was unavailable. Knotport tries again in ${Math.round(TRANSIENT_RETRY_DELAY_MS / 1000)} s, and moves this chat to another agent if it keeps happening.`
  }
}

function retryLater(
  host: FailoverHost,
  state: SessionState,
  input: SessionFailoverInput,
  agent: string,
  plan: RetryPlan
): Promise<SessionFailoverOutcome> {
  const { delayMs, attempt, notice } = plan
  const retryAt = Date.now() + delayMs
  clearTimeout(state.retry)
  state.retry = setTimeout(() => {
    state.retry = undefined
    const record = host.deps.store.getRecord(input.sessionId)
    // A newer turn ran or runs meanwhile, or a person moved the chat: that turn's outcome decides.
    if (
      sessions.get(input.sessionId) !== state ||
      !record ||
      record.provider !== agent ||
      record.lastTurn?.state === 'open'
    ) {
      return
    }
    void continueSession(host, input.sessionId, continuationText(input)).catch((error: unknown) =>
      console.warn('[provider-failover] throttled retry failed', input.sessionId, error)
    )
  }, delayMs)
  state.retry.unref?.()
  return writeFailoverNote(
    host,
    input.sessionId,
    `provider-failover-retry:${input.failureId}`,
    notice,
    'notice'
  ).then(() => ({ kind: 'retrying', agent, attempt, retryAt, notice }))
}

function continuationText(input: { refusedText?: string; answeringText?: string }): string {
  if (input.refusedText?.trim()) {
    return input.refusedText
  }
  return input.answeringText?.trim()
    ? `${FAILOVER_CONTINUE_TEXT} The previous agent was answering this message when it stopped:\n\n${input.answeringText}`
    : FAILOVER_CONTINUE_TEXT
}
