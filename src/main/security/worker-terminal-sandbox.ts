import {
  TUI_AGENT_CONFIG,
  getTuiAgentLaunchCommand
} from '../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../shared/agent-launch/catalog/tui-agent'
import { parseAgentCommand } from '../../shared/agent-launch/startup/agent-command-plan'
import { KNOTPORT_RUNTIME_SHIM_DIR_ENV, quoteShimArg } from './runtime-shims'
import { definedEnvRecord, type AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'
import { preparedLaunchRoots } from './universal-agent-sandbox-roots'
import { prepareSandboxHostWrites } from './owner-host-writable-roots'
import { wrapAgentSpawnWithWorkspaceSandbox } from './workspace-sandbox-spawn'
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
    args: ['-c', input.launchCommand],
    cwd: input.cwd,
    env: baseEnv,
    platform
  })
  return {
    launchCommand: wrapped.sandboxed
      ? [wrapped.command, ...wrapped.args].map(quoteShimArg).join(' ')
      : input.launchCommand,
    env: wrapped.env,
    sandboxed: wrapped.sandboxed,
    shimDir: wrapped.shimDir
  }
}

/** Wraps a resolved terminal startup launch when `launchSource === 'orchestration'` on a local host. */
export async function withOrchestrationWorkerTerminalSandbox<
  T extends { launchSource?: string; command?: string; env?: Record<string, string> }
>(
  launch: T,
  cwd: string,
  platform: NodeJS.Platform,
  isRemote: boolean,
  agent?: { id: TuiAgent; override?: string },
  sandbox?: AgentSandboxLaunchOptions
): Promise<T> {
  if (!launch.command || launch.launchSource !== 'orchestration' || isRemote) {
    return launch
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
