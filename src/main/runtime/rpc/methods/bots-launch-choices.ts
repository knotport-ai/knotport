// `bots.launchChoices`: the agents a bot can run on this host, each with the models and efforts its
// picker offers, for the owner's phone to set a bot's launch and fallbacks without negotiating
// structured chat sessions. Models come from what this host has saved; the read never starts a
// listing. An agent's CLI and a teammate's share never reach it.
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
import {
  agentPickerEntryOptions,
  agentPickerModels
} from '../../../../shared/agent-launch/picker/agent-launch-picker-catalog'
import { keptSetupCatalog } from '../../../../shared/agent-launch/picker/agent-launch-kept-setup-catalog'
import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import { BOT_AGENTS, type Bot, type BotAgent } from '../../../../shared/bot-types'
import { isCloudBackedBotAgent } from '../../../../shared/bots/bot-agent-choices'
import { botFallbacks } from '../../../../shared/bots/bot-model-chain'
import {
  BotLaunchChoices,
  type BotLaunchChoiceAgent,
  type BotLaunchChoiceModel,
  type BotLaunchChoicesResult
} from '../../../../shared/rpc-contract/bots-launch-choices-params'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { defineMethod, InvalidArgumentError, notShared } from '../core'
import { hostBotAgentChoices } from './bots-agent-choices'
import { ownerOrOwnPhoneOnly } from './bots-caller-gates'

const OWNER_ONLY = "Only the bot's owner reads its launch choices, in Knotport."

const UNKNOWN: AgentSessionModelCatalogResult = { origin: 'unknown' }

/** The models a bot's chats on `agent` may start on and their efforts, as the desktop's bot picker
 *  offers them from `catalog`: hidden models only where a setup already names them. */
export function botLaunchChoiceModels(
  agent: BotAgent,
  catalog: AgentSessionModelCatalogResult,
  named: readonly string[] = []
): BotLaunchChoiceModel[] {
  const entry = {
    agent,
    catalog: keptSetupCatalog(agent, catalog),
    catalogRead: 'settled' as const,
    coherentCatalog: true,
    defaultSurface: 'chat' as const,
    terminal: {}
  }
  return agentPickerModels(entry, 'chat')
    .filter((model) => !model.hidden || named.includes(model.id))
    .map((model) => {
      const effort = agentPickerEntryOptions(entry, model.id, 'chat').find(
        (option) => option.id === 'effort'
      )
      const levels = effort?.kind.type === 'select' ? effort.kind : null
      const efforts = [...new Set(levels?.choices.map((choice) => choice.value) ?? [])]
      const defaultEffort =
        levels && efforts.includes(levels.defaultValue) ? levels.defaultValue : undefined
      return {
        id: model.id,
        label: model.label,
        ...(model.isDefault ? { isDefault: true as const } : {}),
        ...(model.isLegacy ? { isLegacy: true as const } : {}),
        efforts,
        ...(defaultEffort ? { defaultEffort } : {})
      }
    })
}

type ModelCatalog = Awaited<ReturnType<KnotportRuntimeService['structuredAgentModelCatalog']>>

/** This host's saved listing for each agent, read in parallel; an agent with none, or whose read
 *  fails, answers `unknown`. Cloud-backed agents have no listing here. */
async function savedCatalogs(
  catalog: ModelCatalog | null,
  agents: readonly BotAgent[]
): Promise<Map<BotAgent, AgentSessionModelCatalogResult>> {
  const reads = await Promise.all(
    agents.map(async (agent): Promise<[BotAgent, AgentSessionModelCatalogResult]> => {
      if (!catalog || isCloudBackedBotAgent(agent)) {
        return [agent, UNKNOWN]
      }
      const read = await catalog
        .read({ agent, savedOnly: true, progress: false })
        .catch(() => UNKNOWN)
      return [agent, read]
    })
  )
  return new Map(reads)
}

export async function hostBotLaunchChoices(
  runtime: KnotportRuntimeService,
  bot?: Bot
): Promise<BotLaunchChoicesResult> {
  // Saved-only reads start, join or re-check no listing, so the answer never waits on an agent's CLI.
  const catalogOwner = runtime.structuredAgentModelCatalog().catch(() => null)
  const choices = await hostBotAgentChoices(runtime)
  const fallbacks = bot ? botFallbacks(bot) : []
  // The bot's own agents stay listed, saying why, even where they can no longer run.
  const own = bot ? [bot.agent, ...fallbacks.map((setup) => setup.agent)] : []
  const agents = BOT_AGENTS.filter((agent) => choices.agents.includes(agent) || own.includes(agent))
  const named = (agent: BotAgent): string[] =>
    [
      ...(bot?.agent === agent ? [bot.launch?.model] : []),
      ...fallbacks.filter((setup) => setup.agent === agent).map((setup) => setup.launch?.model)
    ].filter((model): model is string => model !== undefined)
  const catalogs = await savedCatalogs(await catalogOwner, agents)
  return {
    agents: agents.map((agent): BotLaunchChoiceAgent => {
      const unavailableReason = choices.unavailable[agent]
      const listing = catalogs.get(agent) ?? UNKNOWN
      return {
        id: agent,
        label: formatAgentTypeLabel(agent),
        available: unavailableReason === undefined,
        ...(unavailableReason ? { unavailableReason } : {}),
        modelsListed: listing.origin !== 'unknown',
        models: botLaunchChoiceModels(agent, listing, named(agent))
      }
    }),
    defaultAgent: choices.defaultAgent ?? null,
    ...(bot
      ? {
          bot: {
            id: bot.id,
            agent: bot.agent,
            ...(bot.launch ? { launch: bot.launch } : {}),
            fallbacks
          }
        }
      : {})
  }
}

export const BOT_LAUNCH_CHOICES_METHOD = defineMethod({
  name: 'bots.launchChoices',
  ...notShared('workspace'),
  params: BotLaunchChoices,
  handler: async ({ botId }, context) => {
    ownerOrOwnPhoneOnly(context, OWNER_ONLY)
    const { runtime } = context
    runtime.bots.assertEnabled()
    const bot =
      botId === undefined ? undefined : runtime.bots.list().find((entry) => entry.id === botId)
    if (botId !== undefined && !bot) {
      throw new InvalidArgumentError('bot_not_found')
    }
    return hostBotLaunchChoices(runtime, bot)
  }
})
