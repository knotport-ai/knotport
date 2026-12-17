export type SleepingAgentLaunchConfig = {
  /** How a worker was launched. A saved thread delegates to the provider, with no permission override. */
  workerPermission?: 'ask' | 'full-access' | 'saved-thread'
  agentCommand?: string
  agentArgs: string
  agentEnv: Record<string, string>
  ompResumeFilePath?: string
}

export function buildSleepingAgentLaunchConfig(args: {
  workerPermission?: SleepingAgentLaunchConfig['workerPermission']
  agentCommand?: string | null
  agentArgs?: string | null
  agentEnv?: Record<string, string> | null
  ompResumeFilePath?: string | null
}): SleepingAgentLaunchConfig {
  return {
    ...(args.workerPermission ? { workerPermission: args.workerPermission } : {}),
    ...(args.agentCommand?.trim() ? { agentCommand: args.agentCommand } : {}),
    agentArgs: args.agentArgs ?? '',
    // Startup env may contain prompt/pane transport; persist only Knotport-managed launch inputs.
    agentEnv: args.agentEnv ? { ...args.agentEnv } : {},
    ...(args.ompResumeFilePath?.trim() ? { ompResumeFilePath: args.ompResumeFilePath.trim() } : {})
  }
}
