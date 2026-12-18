import type { PreflightRuntimeContext } from '../../../ipc/preflight/preflight-runtime-target'
import { detectAgentCommandsOnHost } from '../../../preflight/agent-command-detection'
import {
  getTuiAgentDetectCommands,
  TUI_AGENT_CONFIG
} from '../../../../shared/agent-launch/catalog/tui-agent-config'
import {
  tokenizeStartupCommand,
  type AgentStartupShell
} from '../../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { findAgentExecutableIndex } from '../../../../shared/agent-launch/startup/agent-executable-args'
import type { TerminalCreateOptions } from './terminal-create-options'

export function usesTerminalCommandAliases(
  agent: unknown
): agent is 'qoder' | 'codebuddy' | 'kimi' {
  return agent === 'qoder' || agent === 'codebuddy' || agent === 'kimi'
}

export async function resolveTerminalCommandAlias<
  T extends Pick<TerminalCreateOptions, 'launchAgent' | 'command' | 'launchConfig'>
>(
  options: T,
  host: {
    connectionId?: string | null
    context?: PreflightRuntimeContext
    shell: AgentStartupShell
  },
  detect = detectAgentCommandsOnHost
): Promise<T> {
  if (!usesTerminalCommandAliases(options.launchAgent) || !options.command) {
    return options
  }
  // Legacy SSH launches have no local PATH authority. Paired hosts resolve on their own runtime.
  if (host.connectionId && options.launchAgent !== 'qoder') {
    return options
  }
  const parsed = tokenizeStartupCommand(options.command, host.shell)
  // Explicit paths and configured recipes remain owned by the caller.
  if (!parsed.ok) {
    return options
  }
  const config = TUI_AGENT_CONFIG[options.launchAgent]
  const executableIndex = findAgentExecutableIndex(
    parsed.tokens,
    host.shell,
    (token) => token === config.detectCmd
  )
  if (executableIndex === -1 || parsed.tokens.slice(0, executableIndex).includes('--')) {
    return options
  }
  const candidates = getTuiAgentDetectCommands(config)
  const found = await detect(candidates, host)
  const selected = candidates.find((candidate) => found.has(candidate))
  if (!selected || selected === parsed.tokens[executableIndex]) {
    return options
  }
  const first = parsed.spans[executableIndex]
  if (!first) {
    return options
  }
  const saved = options.launchConfig?.agentCommand
  const agentCommand =
    saved && saved.split(/\s/, 1)[0] === config.detectCmd
      ? selected + saved.slice(config.detectCmd.length)
      : saved
  return {
    ...options,
    command: options.command.slice(0, first.start) + selected + options.command.slice(first.end),
    ...(options.launchConfig
      ? {
          launchConfig: {
            ...options.launchConfig,
            agentCommand
          }
        }
      : {})
  }
}
