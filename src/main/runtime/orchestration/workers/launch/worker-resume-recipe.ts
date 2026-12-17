import { isDeepStrictEqual } from 'node:util'
import {
  getTuiAgentLaunchCommand,
  TUI_AGENT_CONFIG
} from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import {
  agentPermissionArgs,
  agentPermissionEnv
} from '../../../../../shared/agent-launch/permissions/tui-agent-permission-choice'
import { liftAgentPermissionArgs } from '../../../../../shared/agent-launch/permissions/tui-agent-permission-lift'
import { parseAgentCommand } from '../../../../../shared/agent-launch/startup/agent-command-plan'
import { getAgentResumeArgv } from '../../../../../shared/agent-launch/startup/agent-resume-argv'
import {
  isResumableTuiAgent,
  type SleepingAgentLaunchConfig
} from '../../../../../shared/agent-session/lifecycle/agent-session-resume'
import { ordinaryWorkerTerminalPermission } from '../../../../security/ordinary-worker-terminal-permissions'
import type { WorkerResumeSession } from '../../db/dispatch-context/worker-follow-up-lineage'

/** Verify historical recipes with the same native preset checker as a fresh launch.
 * Never execute a saved shell command or infer Full from the absence of flags. */
export function workerRecipe({
  agent,
  launchConfig: config,
  providerSession
}: WorkerResumeSession): SleepingAgentLaunchConfig | null {
  const reported = agent === 'claude' ? providerSession.permissionMode : undefined
  const live =
    reported === 'default' || reported === 'ask'
      ? 'ask'
      : reported === 'bypassPermissions'
        ? 'full-access'
        : undefined
  if (reported && !live) {
    return null
  }
  const builtin = getTuiAgentLaunchCommand(TUI_AGENT_CONFIG[agent], process.platform)
  const saved = config?.workerPermission
  const lifted = liftAgentPermissionArgs(agent, config?.agentArgs)
  if (saved === 'saved-thread' && (agent !== 'codex' || lifted.choice)) {
    return null
  }
  const recorded =
    saved ??
    lifted.choice ??
    (Object.keys(agentPermissionEnv(agent, 'full-access')).length ? 'full-access' : live)
  if (recorded !== 'saved-thread' && recorded !== 'ask' && recorded !== 'full-access') {
    return null
  }
  const hasRecipe =
    config &&
    (config.agentCommand || config.agentArgs || saved || Object.keys(config.agentEnv).length)
  if (!hasRecipe && !live) {
    return null
  }
  if (hasRecipe) {
    const command = [builtin, config.agentArgs].filter(Boolean).join(' ')
    if (
      config.agentCommand &&
      !isDeepStrictEqual(
        parseAgentCommand(agent, config.agentCommand),
        parseAgentCommand(agent, command)
      )
    ) {
      return null
    }
    // Check the retained non-permission arguments of a delegated thread against the same allowlist.
    const mode = recorded === 'saved-thread' ? 'ask' : recorded
    const argv =
      recorded === 'saved-thread' ? `${command} ${agentPermissionArgs(agent, mode)}` : command
    const inputs = { ...config, agentCommand: argv }
    if (
      !isDeepStrictEqual(config.agentEnv, agentPermissionEnv(agent, mode)) ||
      !ordinaryWorkerTerminalPermission(
        { id: agent },
        inputs,
        argv,
        config.agentEnv,
        process.platform,
        mode
      )
    ) {
      return null
    }
  }
  // A root hook may narrow an earlier launch. An unexpected escalation needs confirmation.
  if (recorded === 'ask' && live === 'full-access') {
    return null
  }
  const mode = live ?? recorded
  const choice = mode === 'saved-thread' ? 'own' : mode
  return {
    workerPermission: mode,
    agentArgs: [lifted.args, agentPermissionArgs(agent, choice)].filter(Boolean).join(' '),
    agentEnv: agentPermissionEnv(agent, choice),
    ...(config?.ompResumeFilePath ? { ompResumeFilePath: config.ompResumeFilePath } : {})
  }
}

export function workerResumeRecipe(session: WorkerResumeSession) {
  const { agent, providerSession } = session
  if (
    !isResumableTuiAgent(agent) ||
    !getAgentResumeArgv(agent, providerSession, session.launchConfig?.ompResumeFilePath)
  ) {
    return null
  }
  const recipe = workerRecipe(session)
  if (agent !== 'codex' || recipe?.workerPermission !== 'full-access') {
    return recipe
  }
  // The provider owns the saved thread, including any newer manual downgrade.
  const lifted = liftAgentPermissionArgs(agent, recipe.agentArgs)
  return lifted.choice === 'full-access'
    ? { ...recipe, agentArgs: lifted.args, workerPermission: 'saved-thread' as const }
    : null
}
