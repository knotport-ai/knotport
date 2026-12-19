// At startup, a bot on OpenAI Dots with no key to reach it (one older builds gave Dots by default)
// moves to the agent New bot would pick here. Its Home chat switches in place, so the conversation
// continues, under a notice saying why.
import type { Bot } from '../../shared/bot-types'
import { botProviderDisplayName } from '../../shared/bots/provider-failover'
import { hasOpenAiDotsApiKey } from '../openai-dots/openai-dots-api-key-store'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { applyBotProviderFailover } from './bot-provider-failover'
import { defaultBotAgent } from './default-bots'

export function unconnectedCloudBotNotice(fromAgent: string, toAgent: string): string {
  return `Switched to ${botProviderDisplayName(toAgent)} (${botProviderDisplayName(fromAgent)} isn't set up on this computer)`
}

async function unconnected(bot: Bot): Promise<boolean> {
  // A key store that can't be read keeps the bot where it is: only a missing key moves it.
  return bot.agent === 'openai-dots' && !(await hasOpenAiDotsApiKey(bot.id).catch(() => true))
}

export async function moveUnconnectedCloudBots(runtime: KnotportRuntimeService): Promise<void> {
  try {
    const bots = runtime.requireStore().getBots?.() ?? []
    const stranded = (
      await Promise.all(bots.map(async (bot) => ((await unconnected(bot)) ? [bot] : [])))
    ).flat()
    if (stranded.length === 0) {
      return
    }
    const pick = await defaultBotAgent(runtime)
    // Undetected agents leave the bots for the next startup rather than guessing.
    if (pick.kind === 'not-yet') {
      return
    }
    for (const bot of stranded) {
      await applyBotProviderFailover(runtime, {
        bot,
        fromAgent: bot.agent,
        targetAgent: pick.agent,
        notice: unconnectedCloudBotNotice(bot.agent, pick.agent),
        // Its cloud agent is gone for good: the new agent becomes its primary.
        replacePrimary: true
      })
    }
  } catch (error) {
    console.warn('[bots] bots on an unconnected cloud agent could not be moved', error)
  }
}
