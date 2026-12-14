import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentLaunchPreferences } from '../../../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import type { SessionOptionValue } from '../../../../shared/native-chat/input/native-chat-session-options'
import type { RuntimeManagedWorktreeCreateArgs } from '../creation/runtime-managed-worktree-create-types'
import type { AgentSandboxLaunchOptions } from '../../../security/universal-agent-sandbox'
import { workerSessionSandbox } from '../../terminal/launch/terminal-create-options'
import type { BuiltWorktreeAgentStartup } from './runtime-worktree-agent-startup'

export async function resolveWorktreeCreateAgentStartup(
  args: Omit<RuntimeManagedWorktreeCreateArgs, 'repoSelector' | 'name'>,
  build: (
    agent: TuiAgent,
    prompt: string | undefined,
    preferences: AgentLaunchPreferences | undefined,
    inputs: {
      agentArgs?: string | null
      sessionOptions?: Readonly<Record<string, SessionOptionValue>>
      extraAgentArgs?: string
      suppressStartupUpdatePrompt?: boolean
      launchSource?: string
      onPromptCarry?: (carried: boolean) => void
      workerSandbox?: AgentSandboxLaunchOptions
      forceLine?: true
    }
  ) => Promise<BuiltWorktreeAgentStartup> | BuiltWorktreeAgentStartup
) {
  if (args.startup || !args.startupAgent) {
    return null
  }
  const built = await build(args.startupAgent, args.startupPrompt, args.startupLaunchPreferences, {
    ...(args.startupAgentArgs !== undefined ? { agentArgs: args.startupAgentArgs } : {}),
    ...(args.startupSessionOptions ? { sessionOptions: args.startupSessionOptions } : {}),
    ...(args.startupExtraAgentArgs ? { extraAgentArgs: args.startupExtraAgentArgs } : {}),
    ...(args.startupSuppressUpdatePrompt ? { suppressStartupUpdatePrompt: true } : {}),
    ...(args.startupLaunchSource ? { launchSource: args.startupLaunchSource } : {}),
    workerSandbox: args[workerSessionSandbox],
    ...(args.onStartupPromptCarry ? { onPromptCarry: args.onStartupPromptCarry } : {}),
    ...(args.startupPromptCarry === 'force-line' ? { forceLine: true as const } : {})
  })
  return args.startupAccountEnv
    ? {
        ...built,
        startup: { ...built.startup, env: { ...built.startup.env, ...args.startupAccountEnv } }
      }
    : built
}
