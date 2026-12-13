import { formatUsageLimitResetClock } from '../../../shared/agent-session/failures/agent-session-usage-limit'
import { isBotAgent, type BotAgent } from '../../../shared/bot-types'
import {
  botProviderDisplayName,
  isProviderRateLimited
} from '../../../shared/bots/provider-failover'
import { isAutoSwitchProviderOnLimitEnabled } from '../../../shared/settings/auto-switch-provider-on-limit'
import { readReadyBotAgents } from '../../bots/bot-provider-failover'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { chooseFailoverAgent } from './failover-agent-choice'
import { providerLimitLedger } from './provider-limit-ledger'

/** A new worker asked for an agent this host just saw refuse (spent quota, throttling, a failed
 *  start) starts on the next available agent instead; null starts it as asked. */
export async function limitedWorkerAgentFallback(
  runtime: KnotportRuntimeService,
  agent: string | undefined
): Promise<{ agent: BotAgent; warning: string } | null> {
  if (!agent || !isAutoSwitchProviderOnLimitEnabled(runtime.requireStore().getSettings())) {
    return null
  }
  const now = Date.now()
  const seen = providerLimitLedger.get(agent)
  const rateLimits = await runtime
    .getUsageRateLimits?.()
    ?.getState()
    .catch(() => null)
  const reading = isBotAgent(agent) && isProviderRateLimited(agent, rateLimits, now)
  if (!seen && !reading) {
    return null
  }
  const target = chooseFailoverAgent({
    currentAgent: agent,
    readyAgents: await readReadyBotAgents(runtime).catch(() => []),
    rateLimits,
    unavailable: providerLimitLedger.unavailableAgents(),
    tried: new Set(),
    now
  })
  if (!target) {
    return null
  }
  const name = botProviderDisplayName(agent)
  const why =
    seen?.reason === 'throttle'
      ? 'kept rate limiting requests'
      : seen?.reason === 'start-failed'
        ? 'failed to start'
        : `reached its usage limit${seen?.resetsAt !== undefined ? ` (resets ${formatUsageLimitResetClock(seen.resetsAt, now, undefined, { short: true })})` : ''}`
  return {
    agent: target,
    warning: `${name} ${why}, so this worker started on ${botProviderDisplayName(target)} instead.`
  }
}
