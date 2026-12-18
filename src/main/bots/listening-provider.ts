import { runProcess } from '@knotport/process-host'
import { parseAntigravityLevelModelId } from '../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-antigravity'
import { getAgentSessionOptionLaunchCatalog } from '../../shared/agent-session/options/agent-session-option-catalog'
import { isBotAgent, type BotAgent } from '../../shared/bot-types'
import { botLaunchFromChoices } from '../../shared/bots/bot-launch'
import { botAgentChoices } from '../../shared/bots/bot-agent-choices'
import type { BotAgentSetup } from '../../shared/bots/bot-agent-setup'
import {
  isProviderAuthenticated,
  isProviderRateLimited,
  rateLimitsForBotAgent
} from '../../shared/bots/provider-health'
import { providerLimitLedger } from '../providers/failover/provider-limit-ledger'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { hostBotAgentMenu } from '../runtime/rpc/methods/bots-agent-choices'
import { listeningCatalog } from '../speech/listening-catalog'
import { botStartOptions } from './bot-start-options'
import { claudeConfigDirEnvPatch } from '../claude/structured/launch/claude-config-dir-pin'

// Check the program and account a new native chat will use. A CLI on PATH or a
// remembered account label alone is not evidence of a current sign-in.
export async function chatSignedIn(
  runtime: KnotportRuntimeService,
  agent: 'claude' | 'codex' | 'antigravity'
) {
  if (agent === 'antigravity') {
    const { hostChatRoute } =
      await import('../runtime/rpc/methods/accounts/antigravity-chat-backend')
    return (await hostChatRoute(runtime)).agy === 'signedIn'
  }
  const { structuredAgentRuntimeMetadata } =
    await import('../runtime/agent-session/installation/structured-agent-runtime-metadata')
  const { resolveHostStructuredAgentLaunchEnvironment } =
    await import('../runtime/agent-session/launch/structured-agent-launch-support')
  const program = structuredAgentRuntimeMetadata(agent)?.chatProgram
  const home = await runtime.resolveStructuredAgentAccountHome(agent)
  if (!program || !('path' in home)) {
    return false
  }
  const settings = runtime.requireStore().getSettings()
  const base = await resolveHostStructuredAgentLaunchEnvironment(agent, settings)
  const launch = await program.resolve(base, settings)
  const args = agent === 'claude' ? ['auth', 'status', '--json'] : ['login', 'status']
  // Pinning Claude's default directory, even by its own name, moves it to another Keychain login.
  const account =
    agent === 'claude'
      ? claudeConfigDirEnvPatch(home.path, { env: launch.env })
      : { [home.variable]: home.path }
  const result = await runProcess({
    program: launch.command,
    args: [...launch.prefixArgs, ...args],
    env: { ...launch.env, ...account },
    timeoutMs: 5000,
    maxOutputBytes: 1024 * 1024
  })
  if (result.code !== 0 || result.timedOut || result.signal) {
    throw new Error(`Could not check ${agent} login status`)
  }
  return agent === 'codex' || JSON.parse(result.stdout)?.loggedIn === true
}

export function chatSetup(agent: BotAgent, model: string): BotAgentSetup {
  const level = agent === 'antigravity' && parseAntigravityLevelModelId(model)
  return {
    agent,
    launch:
      level && level.separator === '-'
        ? { model: level.family, options: { effort: level.level } }
        : { model }
  }
}

/** Pick a session-local launch. Never change the Bot or transfer options between providers. */
export async function listeningProvider(
  runtime: KnotportRuntimeService,
  model: string | null,
  target: BotAgentSetup
): Promise<BotAgentSetup | null> {
  const [menu, limits] = await Promise.all([
    hostBotAgentMenu(runtime),
    runtime
      .getUsageRateLimits()
      ?.getState()
      .catch(() => null)
  ])
  const settings = runtime.requireStore().getSettings()
  const catalog = listeningCatalog(settings)
  const active = model && catalog.get(model)
  const ready = botAgentChoices(menu, undefined, true)
  const candidates: BotAgentSetup[] = []
  const { agent } = target
  const { model: selected, ...options } = botStartOptions(() => settings, target, true)
  const listed =
    agent === 'antigravity' || agent === 'claude' || agent === 'codex'
      ? [...catalog.values()].some(
          (entry) =>
            entry.agentId === agent &&
            (entry.model === selected || chatSetup(agent, entry.model).launch?.model === selected)
        )
      : getAgentSessionOptionLaunchCatalog(agent)?.models.some((entry) => entry.id === selected)
  if (!selected || listed) {
    candidates.push({ agent, launch: botLaunchFromChoices({ model: selected, options }) })
  }
  if (active && isBotAgent(active.agentId)) {
    candidates.push(chatSetup(active.agentId, active.model))
  }
  // Fall back to an available provider without inheriting another provider’s options.
  for (const agent of new Set(['codex' as const, ...ready])) {
    candidates.push({ agent })
  }
  const tried = new Set<BotAgent>()
  for (const candidate of candidates) {
    const { agent } = candidate
    if (
      tried.has(agent) ||
      !ready.includes(agent) ||
      settings.disabledTuiAgents?.includes(agent) ||
      settings.agentCmdOverrides?.[agent]?.trim() ||
      providerLimitLedger.get(agent) ||
      isProviderRateLimited(agent, limits)
    ) {
      continue
    }
    tried.add(agent)
    const reading = rateLimitsForBotAgent(agent, limits)
    if (
      reading?.status === 'unavailable' ||
      (reading?.usageMetadata?.failureKind && !isProviderAuthenticated(agent, limits))
    ) {
      continue
    }
    const signedIn =
      agent === 'claude' || agent === 'codex' || agent === 'antigravity'
        ? await chatSignedIn(runtime, agent).catch(() => false)
        : menu.cloudReadyAgents?.includes(agent) ||
          (reading?.status === 'ok' && isProviderAuthenticated(agent, limits))
    if (signedIn) {
      return candidate
    }
  }
  return null
}
