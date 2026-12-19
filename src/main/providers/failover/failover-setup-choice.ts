import type { Bot } from '../../../shared/bot-types'
import type { BotAgentSetup } from '../../../shared/bots/bot-agent-setup'
import {
  hasBotFallbacks,
  nextBotChainSetup,
  planBotTurnModels
} from '../../../shared/bots/bot-model-chain'
import { chooseFailoverAgent } from './failover-agent-choice'

/** A bot with an ordered chain moves along it, onto each setup's own model and options; a bot
 *  without one, and a worker, takes any ready agent with the most headroom, as before. */
export function chooseFailoverSetup(
  bot: Bot | null,
  input: Parameters<typeof chooseFailoverAgent>[0]
): BotAgentSetup | null {
  if (bot && hasBotFallbacks(bot)) {
    const planned = planBotTurnModels(bot, null)
    return planned.ok
      ? nextBotChainSetup({
          plan: planned.plan,
          currentAgent: input.currentAgent,
          tried: input.tried,
          health: {
            readyAgents: input.readyAgents,
            rateLimits: input.rateLimits,
            unavailable: input.unavailable,
            authenticatedAgents: ['openai-dots'],
            now: input.now
          }
        }).setup
      : null
  }
  const agent = chooseFailoverAgent(input)
  return agent ? { agent } : null
}
