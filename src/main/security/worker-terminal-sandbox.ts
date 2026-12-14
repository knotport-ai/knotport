import {
  TUI_AGENT_CONFIG,
  getTuiAgentLaunchCommand
} from '../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../shared/agent-launch/catalog/tui-agent'
import type { SleepingAgentLaunchConfig } from '../../shared/agent-session/lifecycle/agent-session-resume'
import type { AgentPermissionChoice } from '../../shared/agent-launch/permissions/tui-agent-permission-choice'
import { ordinaryWorkerTerminalPermission } from './ordinary-worker-terminal-permissions'
import {
  hasOrdinaryWorkerReservation,
  mayUseOrdinaryWorkerLaunch
} from './ordinary-owner-execution'
import { parseAgentCommand } from '../../shared/agent-launch/startup/agent-command-plan'
import { KNOTPORT_GUARDED_PATH_RESTORE } from '../../shared/shell/launch/knotport-cli-shell-path'
import { isSensitiveInheritedEnvVar } from '../../shared/native-chat/settings/native-chat-shell-environment'
import { KNOTPORT_RUNTIME_SHIM_DIR_ENV, quoteShimArg } from './runtime-shims'
import { definedEnvRecord, type AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'
import { preparedLaunchRoots } from './universal-agent-sandbox-roots'
import { prepareSandboxHostWrites } from './owner-host-writable-roots'
import {
  ORDINARY_OWNER_ENV_TO_DELETE,
  wrapAgentSpawnWithWorkspaceSandbox
} from './workspace-sandbox-spawn'
import {
  prepareWorkspaceSandbox,
  requiresPackagedWorkspaceSandbox
} from './workspace-sandbox-guard'

/** Wraps a local orchestration worker terminal startup command; never call for human user terminals. */
export function wrapWorkerTerminalCommandWithWorkspaceSandbox(input: {
  launchCommand: string
  cwd?: string
  env?: Readonly<Record<string, string | undefined>>
  platform?: NodeJS.Platform
  sandbox?: AgentSandboxLaunchOptions
}): {
  launchCommand: string
  env: Record<string, string>
  sandboxed: boolean
  shimDir: string | null
} {
  const platform = input.platform ?? process.platform
  const baseEnv = definedEnvRecord(input.env)
  if (platform === 'win32') {
    return { launchCommand: input.launchCommand, env: baseEnv, sandboxed: false, shimDir: null }
  }
  if (
    !input.sandbox?.githubWorkerDispatch &&
    !requiresPackagedWorkspaceSandbox(platform) &&
    input.launchCommand.includes('knotport-guard') &&
    input.launchCommand.includes(' exec --policy-json ')
  ) {
    return {
      launchCommand: input.launchCommand,
      env: baseEnv,
      sandboxed: true,
      shimDir: baseEnv[KNOTPORT_RUNTIME_SHIM_DIR_ENV] ?? null
    }
  }
  const wrapped = wrapAgentSpawnWithWorkspaceSandbox({
    principalKind: 'worker',
    ...input.sandbox,
    command: '/bin/sh',
    args: ['-c', `${KNOTPORT_GUARDED_PATH_RESTORE}\n${input.launchCommand}`],
    cwd: input.cwd,
    env: baseEnv,
    platform
  })
  const args = [...wrapped.args]
  if (wrapped.nativeOwnerExecution) {
    const removed = new Set(ORDINARY_OWNER_ENV_TO_DELETE)
    for (const key of Object.keys({ ...process.env, ...baseEnv })) {
      if (isSensitiveInheritedEnvVar(key) && !Object.hasOwn(wrapped.env, key)) {
        removed.add(key)
      }
    }
    // PTYs overlay the base environment again. Strip inherited values in the launched shell.
    const names = [...removed].filter((key) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key))
    args[1] = `unset ${names.join(' ')}\n${args[1]}`
  }
  return {
    launchCommand:
      wrapped.sandboxed || wrapped.shimsEnabled || wrapped.nativeOwnerExecution
        ? [wrapped.command, ...args].map(quoteShimArg).join(' ')
        : input.launchCommand,
    env: wrapped.env,
    sandboxed: wrapped.sandboxed,
    shimDir: wrapped.shimDir
  }
}

/** Wraps a resolved terminal startup launch when `launchSource === 'orchestration'` on a local host. */
export async function withOrchestrationWorkerTerminalSandbox<
  T extends {
    launchSource?: string
    command?: string
    env?: Record<string, string>
    launchConfig?: SleepingAgentLaunchConfig
  }
>(
  launch: T,
  cwd: string,
  platform: NodeJS.Platform,
  isRemote: boolean,
  agent?: { id: TuiAgent; override?: string },
  sandbox?: AgentSandboxLaunchOptions,
  choice?: AgentPermissionChoice
): Promise<T> {
  if (!launch.command || launch.launchSource !== 'orchestration' || isRemote) {
    return launch
  }
  const reserved = sandbox?.sessionId && hasOrdinaryWorkerReservation(sandbox.sessionId)
  if (sandbox?.ordinaryWorkerRequested && !reserved) {
    throw new Error('The worker’s native execution reservation expired before launch')
  }
  if (sandbox && reserved) {
    const mode = ordinaryWorkerTerminalPermission(
      agent,
      launch.launchConfig,
      launch.command,
      launch.env,
      platform,
      choice
    )
    if (mode) {
      const candidate = {
        ...sandbox,
        actsFor: 'owner',
        githubWorkerDispatch: true,
        nativeWorkerTerminal: { mode, cwd }
      } as const
      if (!mayUseOrdinaryWorkerLaunch(candidate, platform, cwd)) {
        throw new Error('The worker’s native execution authority changed before launch')
      }
      const wrapped = wrapWorkerTerminalCommandWithWorkspaceSandbox({
        launchCommand: launch.command,
        sandbox: candidate,
        cwd,
        env: launch.env,
        platform
      })
      return { ...launch, command: wrapped.launchCommand, env: wrapped.env }
    }
    if (choice === 'ask') {
      throw new Error(
        'This terminal launch cannot enforce native Ask. Use a chat or a stock terminal preset that supports Ask.'
      )
    }
  }
  await prepareWorkspaceSandbox(platform)
  const program =
    agent &&
    parseAgentCommand(
      getTuiAgentLaunchCommand(TUI_AGENT_CONFIG[agent.id], platform),
      agent.override
    )
  const [roots, hostWrites] = await Promise.all([
    preparedLaunchRoots(launch.env ?? {}, [program?.ok ? program.binary : agent?.id, 'node', 'uv']),
    prepareSandboxHostWrites(sandbox ?? {}, launch.env ?? {}, platform)
  ])
  const { launchCommand, env } = wrapWorkerTerminalCommandWithWorkspaceSandbox({
    launchCommand: launch.command,
    sandbox: {
      ...sandbox,
      githubWorkerDispatch: true,
      hostWrites,
      readableRoots: [...(sandbox?.readableRoots ?? []), ...roots],
      agentId: agent?.id,
      agentCommand: program?.ok ? program.binary : agent?.id
    },
    cwd,
    env: launch.env,
    platform
  })
  return { ...launch, command: launchCommand, env }
}
