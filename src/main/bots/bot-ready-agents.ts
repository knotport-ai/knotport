import type { BotAgent } from '../../shared/bot-types'
import { botAgentChoices } from '../../shared/bots/bot-agent-choices'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { hostBotAgentMenu } from '../runtime/rpc/methods/bots-agent-choices'

const READY_AGENTS_CACHE_TTL_MS = 15_000

type ReadyAgentsCacheEntry = {
  agents: BotAgent[]
  fetchedAt: number
}

const readyAgentsCache = new WeakMap<KnotportRuntimeService, ReadyAgentsCacheEntry>()

/** The agents this host runs chats on now: installed, signed in, ready (cached briefly). */
export async function readReadyBotAgents(runtime: KnotportRuntimeService): Promise<BotAgent[]> {
  const cached = readyAgentsCache.get(runtime)
  const now = Date.now()
  if (cached && now - cached.fetchedAt < READY_AGENTS_CACHE_TTL_MS) {
    return cached.agents
  }
  const model = await hostBotAgentMenu(runtime)
  const agents = botAgentChoices(model, undefined, true)
  readyAgentsCache.set(runtime, { agents, fetchedAt: now })
  return agents
}

export function clearReadyBotAgentsCache(runtime?: KnotportRuntimeService): void {
  if (runtime) {
    readyAgentsCache.delete(runtime)
  }
}
