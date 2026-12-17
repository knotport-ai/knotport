import { syncDefaultBotHomePermissions } from './bot-home-permission-sync'
// Gives this profile the default bots (`DEFAULT_BOTS`) it has not had yet, on the agent New bot would
// pick here. The desktop runs it at startup, when onboarding closes and when bots are turned on.
import { BOT_NEW_AGENT_PRIORITY, type BotAgent } from '../../shared/bot-types'
import { botAgentChoices, newBotAgentOnHost } from '../../shared/bots/bot-agent-choices'
import { DEFAULT_BOTS } from '../../shared/bots/default-bots'
import {
  isAutoSwitchProviderOnLimitEnabled,
  selectHealthyFallbackProvider
} from '../../shared/bots/provider-failover'
import type { Store } from '../persistence/loading-store/store'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { hostBotAgentMenu } from '../runtime/rpc/methods/bots-agent-choices'

/** `not-yet` while this host's agents could not be detected: the next trigger tries again. */
export type DefaultBotAgentPick = { kind: 'agent'; agent: BotAgent } | { kind: 'not-yet' }

/** The agent New bot would pick here: the owner's default when a bot can run it, else the best ready
 *  agent; never a cloud-backed one nobody set up. */
export async function defaultBotAgent(
  runtime: KnotportRuntimeService
): Promise<DefaultBotAgentPick> {
  const model = await hostBotAgentMenu(runtime)
  if (model.detection.detectedIds === null) {
    return { kind: 'not-yet' }
  }
  const settings = runtime.requireStore().getSettings()
  const defaultAgent = settings.defaultTuiAgent
  // With no bot chat offered here, the bots still come on the agent the person picked, and their
  // chat shows it missing.
  const picked =
    BOT_NEW_AGENT_PRIORITY.find((agent) => agent === defaultAgent) ?? BOT_NEW_AGENT_PRIORITY[0]
  const initial = newBotAgentOnHost(model, defaultAgent) ?? picked
  if (isAutoSwitchProviderOnLimitEnabled(settings)) {
    const rateLimits = await runtime
      .getUsageRateLimits?.()
      ?.getState()
      .catch(() => null)
    const fallback = selectHealthyFallbackProvider({
      currentAgent: initial,
      readyAgents: botAgentChoices(model, undefined, true),
      authenticatedAgents: model.cloudReadyAgents,
      rateLimits
    })
    if (fallback) {
      return { kind: 'agent', agent: fallback.agent }
    }
  }
  return { kind: 'agent', agent: initial }
}

function wanted(runtime: KnotportRuntimeService): boolean {
  const store = runtime.requireStore()
  const seen = store.getDefaultBotsSeeded?.() ?? []
  return (
    runtime.bots.enabled() &&
    typeof store.getOnboarding?.().closedAt === 'number' &&
    DEFAULT_BOTS.some((bot) => !seen.includes(bot.id))
  )
}

async function makeMissingDefaultBots(runtime: KnotportRuntimeService): Promise<void> {
  await runtime.bots.defaults.migrate()
  if (!wanted(runtime)) {
    return
  }
  const pick = await defaultBotAgent(runtime)
  // Detection can take seconds, in which bots may have been turned off.
  if (pick.kind === 'not-yet' || !wanted(runtime)) {
    return
  }
  for (const bot of DEFAULT_BOTS) {
    await runtime.bots.defaults.ensure({ bot, agent: pick.agent })
  }
}

/** A failure waits for the next trigger: startup, onboarding closing, or bots turned on. */
export async function ensureDefaultBots(runtime: KnotportRuntimeService): Promise<void> {
  try {
    await runtime.bots.defaults.attempt(() => makeMissingDefaultBots(runtime))
  } catch (error) {
    console.warn('[bots] default bots could not be made', error)
  }
  // Publish after the attempt so listings waiting on migration or creation see its settled status.
  runtime.notifyBotsChanged({ kinds: ['bot'] })
}

/** The desktop's triggers besides onboarding closing, which its IPC handler reports. */
export function installDefaultBots(
  runtime: KnotportRuntimeService,
  store: { onSettingsChanged: Store['onSettingsChanged'] }
): void {
  void ensureDefaultBots(runtime)
  void syncDefaultBotHomePermissions(runtime)
  store.onSettingsChanged((updates) => {
    if (
      'agentPermissionDefault' in updates ||
      'agentPermissionOverrides' in updates ||
      'nativeChatPermissionMode' in updates
    ) {
      void syncDefaultBotHomePermissions(runtime)
    }
    if (updates.botsEnabled === true) {
      void ensureDefaultBots(runtime)
    }
  })
}
