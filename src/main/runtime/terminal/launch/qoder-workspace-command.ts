import type { TerminalCreateOptions } from './terminal-create-options'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import type { TerminalWorkspaceLaunchScope } from '../../orchestration/terminal-authority/structured-sessions/runtime-legacy-worker-terminal-recovery-types'
import {
  agentLaunchQuotingShell,
  remoteExecutionPlatform,
  type AgentLaunchRuntime
} from '../../../../shared/agent-launch/startup/agent-launch-runtime'
import { resolveQoderTerminalCommand } from './qoder-terminal-command-resolution'
import { resolveStartupShell } from '../../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { resolvePlainTerminalPtyOptions } from '../../../workspaces/execution-host/local-project-runtime-resolution'
import { agentLaunchPlatformForScope } from './agent-launch-scope-runtime'
import { resolveWslSessionContext } from '../../../daemon/pty-subprocess/wsl-session-context'
import { resolveTerminalStartupCwd } from '../../../../shared/shell/launch/terminal-startup-cwd'

/** Qoder ships under two command names; the launch runs whichever the machine that runs it has. */
export function resolveQoderLaunchCommand(
  launch: TerminalCreateOptions,
  workspace: TerminalWorkspaceLaunchScope,
  store: RuntimeStore,
  runtime: AgentLaunchRuntime | undefined
): Promise<TerminalCreateOptions> {
  if (launch.launchAgent !== 'qoder') {
    return Promise.resolve(launch)
  }
  if (workspace.connectionId) {
    return resolveQoderTerminalCommand(launch, {
      connectionId: workspace.connectionId,
      shell: resolveStartupShell(remoteExecutionPlatform(workspace.path))
    })
  }
  // A command its caller quoted runs under the spawn's own rule; its tokens are what is searched.
  const fact = runtime ?? {
    platform: agentLaunchPlatformForScope(store, workspace),
    pty: resolvePlainTerminalPtyOptions(
      store,
      store.getSettings(),
      workspace.id,
      launch.shellOverride,
      workspace,
      launch.tabId
    )
  }
  // Where the process runs: a `\\wsl$` cwd first, then a WSL shell, as the spawn decides it.
  const wsl = resolveWslSessionContext({
    cwd: resolveTerminalStartupCwd(workspace.path, launch.cwd) ?? workspace.path,
    shellOverride: fact.pty.shellOverride,
    terminalWindowsWslDistro: fact.pty.terminalWindowsWslDistro
  })
  return resolveQoderTerminalCommand(launch, {
    context: wsl ? { wslDistro: wsl.distro } : {},
    shell: agentLaunchQuotingShell(fact)
  })
}
