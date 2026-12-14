import { isTuiAgent } from '../../../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { KnotportRuntimeService } from '../../../../../knotport-runtime'
import { remoteServerName } from '../../../../../orchestration/federation/remote-owned/remote-owned-reads'
import type { RecordedWorkerLaunchOptions } from './launch/recorded-worker-launch-options'
import {
  retryRemoteHostMismatchError,
  retryWorkspaceGoneError
} from './worker-start-selector-refusal'
import type { RetryLaunchRuntime } from './worker-retry-launch-defaults'

export function matchesRetriedAgent(
  runtime: RetryLaunchRuntime,
  remoteServer: boolean,
  effectiveAgent: string | undefined,
  prior: RecordedWorkerLaunchOptions
): boolean {
  if (!effectiveAgent || !prior.agent) {
    return false
  }
  if (
    effectiveAgent === prior.agent ||
    (prior.requestedAgent !== undefined && effectiveAgent === prior.requestedAgent)
  ) {
    return true
  }
  if (remoteServer) {
    return false
  }
  const resolvedEffective = resolveLauncher(runtime, effectiveAgent)
  const resolvedPrior =
    resolveLauncher(runtime, prior.agent) ??
    (prior.requestedAgent ? resolveLauncher(runtime, prior.requestedAgent) : undefined)
  return resolvedEffective !== undefined && resolvedEffective === resolvedPrior
}

export async function inheritRemoteRetryWorktree(
  runtime: RetryLaunchRuntime,
  retryOf: string,
  on: string | undefined,
  prior: {
    environmentId: string
    worktreeId: string | null
    recordedName?: string | null
    peerResolvesMissing?: boolean
  }
): Promise<{ worktree?: string; inheritedWorktree?: true }> {
  if (!on) {
    const serverName = hasServerResolver(runtime)
      ? await remoteServerName(runtime, prior.environmentId, prior.recordedName)
      : (prior.recordedName ?? prior.environmentId)
    throw retryRemoteHostMismatchError(retryOf, serverName)
  }
  const targetServer = await runtime.resolveOrchestrationWorkerServer?.(on)
  if (targetServer?.environmentId !== prior.environmentId) {
    return {}
  }
  if (!prior.worktreeId) {
    if (prior.peerResolvesMissing) {
      return {}
    }
    throw retryWorkspaceGoneError(retryOf)
  }
  return { worktree: `id:${prior.worktreeId}`, inheritedWorktree: true }
}

export function hasServerResolver(
  runtime: RetryLaunchRuntime
): runtime is Pick<KnotportRuntimeService, 'resolveOrchestrationWorkerServer'> {
  return typeof runtime.resolveOrchestrationWorkerServer === 'function'
}

export function resolveLauncher(runtime: RetryLaunchRuntime, selector: string): string | undefined {
  if (isTuiAgent(selector)) {
    return selector
  }
  try {
    return runtime.resolveOrchestrationAgentLauncher?.(selector)
  } catch {
    return undefined
  }
}
