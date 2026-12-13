import type { ProviderProcessLaunch } from '../provider-process/provider-process-launch'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'
import { wrapAgentSpawnWithWorkspaceSandbox } from './workspace-sandbox-spawn'

/** Wraps a `ProviderProcessLaunch` at a CLI runtime spawn boundary. */
export function wrapProviderProcessLaunchWithWorkspaceSandbox<T extends ProviderProcessLaunch>(
  launch: T,
  defaults?: Partial<AgentSandboxLaunchOptions> & {
    inheritedEnv?: NodeJS.ProcessEnv
    platform?: NodeJS.Platform
  }
): T & { sandboxed: boolean; shimDir: string | null } {
  const effectiveEnv: Record<string, string | undefined> = {
    ...(defaults?.inheritedEnv?.PATH ? { PATH: defaults.inheritedEnv.PATH } : {}),
    ...(defaults?.inheritedEnv?.HOME ? { HOME: defaults.inheritedEnv.HOME } : {}),
    ...launch.env
  }
  const wrapped = wrapAgentSpawnWithWorkspaceSandbox({
    ...defaults,
    ...launch.sandbox,
    command: launch.command,
    args: launch.args,
    cwd: launch.cwd,
    env: effectiveEnv,
    platform: defaults?.platform
  })
  return {
    ...launch,
    command: wrapped.command,
    args: wrapped.args,
    env: wrapped.env,
    sandboxed: wrapped.sandboxed,
    shimDir: wrapped.shimDir
  }
}
