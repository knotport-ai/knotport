// A new worker whose agent refuses its brief with a usage limit moves to the next available agent and
// gets the brief there, instead of failing its start.
import { moveWithWorkerCapacity } from './worker-provider-move'
import { formatUsageLimitResetClock } from '../../../shared/agent-session/failures/agent-session-usage-limit'
import { formatProviderFailoverNotice } from '../../../shared/bots/provider-failover'
import { isAutoSwitchProviderOnLimitEnabled } from '../../../shared/settings/auto-switch-provider-on-limit'
import { readReadyBotAgents } from '../../bots/bot-provider-failover'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { OrchestrationError } from '../../runtime/orchestration/orchestration-error'
import { chooseFailoverAgent } from './failover-agent-choice'
import { classifyProviderLimit, type ProviderLimitVerdict } from './provider-limit-classification'
import { providerLimitLedger } from './provider-limit-ledger'

/** Agents one start may move through before its brief failure stands. */
const MAX_BRIEF_MOVES = 3

/** The limit a refused brief names, or null for any other start failure. */
export function refusedBriefLimit(error: unknown, now = Date.now()): ProviderLimitVerdict | null {
  return error instanceof OrchestrationError && error.code === 'dispatch_preamble_undelivered'
    ? classifyProviderLimit({ text: error.message }, now)
    : null
}

/** Sends the brief, and after each limit refusal `moveOff` may move the worker and send it again. */
export async function sendBriefMovingOffLimits<T>(
  send: () => Promise<T>,
  moveOff: (limit: ProviderLimitVerdict) => Promise<boolean>
): Promise<T> {
  for (let moves = 0; ; moves += 1) {
    try {
      return await send()
    } catch (error) {
      const limit = moves < MAX_BRIEF_MOVES ? refusedBriefLimit(error) : null
      if (!limit || !(await moveOff(limit).catch(() => false))) {
        throw error
      }
    }
  }
}

/** Moves a starting worker off the agent that refused its brief; false leaves the start to fail. */
export async function moveWorkerOffRefusedBrief(
  runtime: KnotportRuntimeService,
  sessionId: string,
  limit: ProviderLimitVerdict,
  tried: Set<string>,
  dispatchId: string
): Promise<boolean> {
  const host = getStructuredAgentSessionHost()
  const record = host?.deps.store.getRecord(sessionId)
  if (!host || !record) {
    return false
  }
  const agent = record.provider
  const now = Date.now()
  const seen =
    limit.kind === 'quota'
      ? providerLimitLedger.record(agent, 'quota', limit.resetsAt)
      : providerLimitLedger.record(agent, 'throttle')
  if (!isAutoSwitchProviderOnLimitEnabled(runtime.requireStore().getSettings())) {
    return false
  }
  tried.add(agent)
  const target = chooseFailoverAgent({
    currentAgent: agent,
    readyAgents: await readReadyBotAgents(runtime).catch(() => []),
    rateLimits: await runtime
      .getUsageRateLimits?.()
      ?.getState()
      .catch(() => null),
    unavailable: providerLimitLedger.unavailableAgents(),
    tried,
    now
  })
  if (!target) {
    console.warn('[provider-failover] no agent can take a refused worker brief', {
      sessionId,
      agent
    })
    return false
  }
  const cause = limit.kind === 'quota' ? 'quota' : 'throttle'
  const resetsWhen =
    cause === 'quota' && seen.resetsAt !== undefined
      ? formatUsageLimitResetClock(seen.resetsAt, now, undefined, { short: true })
      : undefined
  const notice = formatProviderFailoverNotice(agent, target, cause, resetsWhen)
  const moved = await moveWithWorkerCapacity(
    runtime,
    host,
    { role: { kind: 'worker', dispatchIds: [dispatchId] }, sessionId },
    agent,
    target,
    notice
  )
  return !('retired' in moved) && moved.moved
}
