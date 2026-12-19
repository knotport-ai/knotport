import { botOnSetup } from '../../../../../shared/bots/bot-agent-setup'
import { isDefaultSuperagent } from '../../../../../shared/bots/default-bots'
import { chatSetup, chatSignedIn } from '../../../../bots/listening-provider'
import { botTurns, runtimeBotAutomationSessions } from '../../../../bots/bot-automation-sessions'
import { systemBackgroundRunPower } from '../../../../bots/bot-background-run-power'
import { requireStructuredHostUnlessShuttingDown } from '../../../../bots/bot-structured-host'
import { watchBotTurnEnds } from '../../../../bots/bot-run-turn-watch'
import { runQuadrantTurn } from '../../../../bots/quadrant-run'
import { mergeBotEffectiveSkillRepoIds } from '../../../../bots/bot-project-runtime-env'
import { linkedSkillListing } from '../../../../bots/bot-skill-projects'
import { readBotOwnSkills } from '../../../../bots/bot-own-skills'
import { botHomeFolder } from '../../../../bots/bot-home'
import { providerLimitLedger } from '../../../../providers/failover/provider-limit-ledger'
import { isHostShuttingDown } from '../../../../startup/quit/host-shutdown-state'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import type { Store } from '../../../../persistence/loading-store/store'
import { scanModels } from './selector'
import { scanProfile } from './profile'
import type { HarnessProfile } from '../../../../../shared/harness/harness-profile'

export async function generateScan(
  runtime: KnotportRuntimeService,
  store: Store,
  prompt: string,
  signal: AbortSignal,
  promptFor?: (profile: HarnessProfile) => string
) {
  const rates = runtime.getUsageRateLimits()
  const current = () =>
    runtime.bots.enabled()
      ? runtime.bots.list().find((entry) => isDefaultSuperagent(entry) && !entry.paused)
      : undefined
  const bot = current()
  if (!bot || !rates) {
    throw new Error('Superagent unavailable')
  }
  const candidates = async () =>
    scanModels(
      await rates.getState(),
      store.getSettings(),
      providerLimitLedger.unavailableAgents(),
      Date.now(),
      bot
    )
  // A refused or failed turn falls through to the next provider. Only an exhausted list defers.
  let failure: unknown
  let deferred = false
  for (const { agentId, model } of await candidates()) {
    signal.throwIfAborted()
    if (!(await chatSignedIn(runtime, agentId).catch(() => false))) {
      continue
    }
    signal.throwIfAborted()
    const setup =
      bot.agent === agentId && bot.launch?.model === model
        ? bot
        : botOnSetup(bot, chatSetup(agentId, model))
    // Reply-only sessions have no filesystem tools. Give the bot its project and skill index without local paths.
    const projects = mergeBotEffectiveSkillRepoIds(bot, store)
    const repos = store.getRepos()
    const [linked, own] = await Promise.all([
      linkedSkillListing(projects, repos).catch(() => []),
      readBotOwnSkills(botHomeFolder(bot), signal).catch(() => null)
    ])
    const skills = [...(own?.skills ?? []), ...linked.flatMap((p) => p.skills)]
      .slice(0, 40)
      .map(({ name, description }) => [name, description.slice(0, 160)])
    const context = {
      projects: repos
        .filter((r) => projects.includes(r.id))
        .slice(0, 40)
        .map((r) => r.displayName),
      skills
    }
    const turn = await runQuadrantTurn(
      {
        sessions: runtimeBotAutomationSessions(runtime, {
          refuseDuringShutdown: true,
          explicitAgent: true
        }),
        watchTurns: async () =>
          watchBotTurnEnds(await requireStructuredHostUnlessShuttingDown(runtime)),
        power: systemBackgroundRunPower(),
        unsettled: runtime.unsettledBotSessions,
        stopTurn: botTurns.stop,
        turnRunning: botTurns.running,
        mayStart: () =>
          !isHostShuttingDown() && current()?.id === bot.id && !providerLimitLedger.get(agentId),
        quotaAvailable: async () =>
          (await candidates()).some((c) => c.agentId === agentId && c.model === model)
      },
      setup,
      [
        'Use your project context to plan this batch.',
        JSON.stringify(context),
        promptFor?.(scanProfile(agentId, model)) ?? prompt
      ].join('\n'),
      signal
    ).catch((error: unknown) => {
      signal.throwIfAborted()
      failure = error
      return null
    })
    if (!turn) {
      continue
    }
    if (turn.deferred) {
      deferred = true
      continue
    }
    return { model: `${agentId}/${model}`, raw: turn.raw }
  }
  if (failure !== undefined && !deferred) {
    throw failure
  }
  return null
}
