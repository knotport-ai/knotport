import { launchNeedsWorkspaceGuard } from './ordinary-owner-authority'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'
import { prepareWorkspaceSandbox } from './workspace-sandbox-guard'

/** Checks knotport-guard ahead of a launch that will run inside it, and does nothing for any other. */
export async function prepareGuardForLaunch(
  sandbox?: AgentSandboxLaunchOptions,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  if (launchNeedsWorkspaceGuard(sandbox)) {
    await prepareWorkspaceSandbox(platform)
  }
}
