import {
  getTuiAgentLaunchCommand,
  TUI_AGENT_CONFIG
} from '../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../shared/agent-launch/catalog/tui-agent'
import type { SleepingAgentLaunchConfig } from '../../shared/agent-session/lifecycle/agent-session-resume'
import {
  agentPermissionArgs,
  agentPermissionEnv,
  type AgentPermissionChoice
} from '../../shared/agent-launch/permissions/tui-agent-permission-choice'
import { parseAgentCommand } from '../../shared/agent-launch/startup/agent-command-plan'

export type NativeWorkerTerminalMode = 'ask' | 'full-access'

/** Attests the host compiler's preset against both its recorded and actual argv.
 *  An explicit Ask needs the native permission flags, including its approval reviewer. */
export function ordinaryWorkerTerminalPermission(
  agent: { id: TuiAgent; override?: string } | undefined,
  config: SleepingAgentLaunchConfig | undefined,
  command: string,
  env: Readonly<Record<string, string>> | undefined,
  platform: NodeJS.Platform,
  choice?: AgentPermissionChoice
): NativeWorkerTerminalMode | undefined {
  if (!agent || !config || (choice !== undefined && choice !== 'ask' && choice !== 'full-access')) {
    return undefined
  }
  // Only a host-supplied choice can attest Ask. Exact historical Full recipes remain supported.
  const mode = choice ?? 'full-access'
  const preset = agentPermissionArgs(agent.id, mode)
  const presetEnv = agentPermissionEnv(agent.id, mode)
  if ((!preset && Object.keys(presetEnv).length === 0) || (mode === 'ask' && agent.override)) {
    return undefined
  }
  const builtin = getTuiAgentLaunchCommand(TUI_AGENT_CONFIG[agent.id], platform)
  const base = parseAgentCommand(agent.id, builtin)
  const configured = parseAgentCommand(agent.id, agent.override)
  if (
    !base.ok ||
    !configured.ok ||
    (agent.override &&
      (configured.divergesFromShell ||
        configured.binaryHasUnquotedShellSyntax ||
        configured.env ||
        configured.prefixArgs.length > 0 ||
        base.prefixArgs.length > 0))
  ) {
    return undefined
  }
  const expectedBinary = agent.override ? configured.binary : base.binary
  const actual = parseAgentCommand(agent.id, command)
  const saved = parseAgentCommand(agent.id, config.agentCommand ?? `${builtin} ${config.agentArgs}`)
  const expected = preset ? parseAgentCommand(agent.id, `${agent.id} ${preset}`) : null
  if (
    !actual.ok ||
    !saved.ok ||
    actual.divergesFromShell ||
    saved.divergesFromShell ||
    actual.binaryHasUnquotedShellSyntax ||
    saved.binaryHasUnquotedShellSyntax ||
    actual.env ||
    saved.env ||
    saved.binary !== expectedBinary ||
    actual.binary !== expectedBinary ||
    (expected && !expected.ok) ||
    base.prefixArgs.some(
      (token, i) => actual.prefixArgs[i] !== token || saved.prefixArgs[i] !== token
    )
  ) {
    return undefined
  }
  const permissionOptions = (argv: readonly string[]): string[] => {
    const args = argv.slice(base.prefixArgs.length)
    const relevant: string[] = []
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]
      const value = args[i + 1]
      if (arg === '--' && value && i === args.length - 2) {
        break
      }
      if (
        value &&
        !value.startsWith('-') &&
        (['--model', '--prompt-interactive'].includes(arg) ||
          (agent.id === 'codex' &&
            arg === '-c' &&
            /^(?:disable_paste_burst|check_for_update_on_startup)=(?:true|false)$/.test(value)))
      ) {
        i++
        continue
      }
      relevant.push(arg)
    }
    return relevant
  }
  const permissionArgs = expected?.prefixArgs ?? []
  const matchesPreset = (tokens: readonly string[]) =>
    JSON.stringify(permissionOptions(tokens)) === JSON.stringify(permissionArgs)
  if (!matchesPreset(actual.prefixArgs) || !matchesPreset(saved.prefixArgs)) {
    return undefined
  }
  if (
    Object.entries(presetEnv).some(
      ([key, value]) => env?.[key] !== value || config.agentEnv[key] !== value
    )
  ) {
    return undefined
  }
  // An extra permission-related environment overlay cannot be proved safe for manual launches.
  if (mode === 'ask' && Object.keys(config.agentEnv).length !== 0) {
    return undefined
  }
  return mode
}
