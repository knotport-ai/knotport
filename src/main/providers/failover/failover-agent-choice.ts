import type { RateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { BOT_AGENTS, type BotAgent } from '../../../shared/bot-types'
import {
  isProviderAuthenticated,
  isProviderRateLimited,
  providerRemainingHeadroomPercent
} from '../../../shared/bots/provider-failover'

/** The agent a limited chat moves to: ready on this host (installed, signed in, runs chats), not
 *  tried for this chat already, not refused lately (quota, throttling, failed start), not shown out
 *  of quota or signed out by its usage reading; most known headroom first, then the bot agent order. */
export function chooseFailoverAgent(input: {
  currentAgent: string
  readyAgents: readonly BotAgent[]
  rateLimits: RateLimitState | null | undefined
  unavailable: ReadonlySet<string>
  tried: ReadonlySet<string>
  now: number
}): BotAgent | null {
  const { rateLimits, now } = input
  const candidates = [...new Set(input.readyAgents)]
    .filter(
      (agent) =>
        agent !== input.currentAgent &&
        !input.tried.has(agent) &&
        !input.unavailable.has(agent) &&
        !isProviderRateLimited(agent, rateLimits, now) &&
        // The menu already proved these signed in; a usage reading that says otherwise still wins.
        isProviderAuthenticated(agent, rateLimits, input.readyAgents)
    )
    .map((agent) => ({ agent, headroom: providerRemainingHeadroomPercent(agent, rateLimits, now) }))
    .filter(({ headroom }) => headroom === null || headroom > 0)
  candidates.sort((a, b) => {
    if ((a.headroom === null) !== (b.headroom === null)) {
      return a.headroom === null ? 1 : -1
    }
    if (a.headroom !== null && b.headroom !== null && a.headroom !== b.headroom) {
      return b.headroom - a.headroom
    }
    return BOT_AGENTS.indexOf(a.agent) - BOT_AGENTS.indexOf(b.agent)
  })
  return candidates[0]?.agent ?? null
}
