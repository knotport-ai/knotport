import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { isActivePeopleOwnerTurn } from '../bots/shared-groups/people-owner-turn-context'
import { AGENT_CAPABILITY_TOKEN_ENV } from '../../shared/security/agent-capability-env'
import {
  GITHUB_BROKER_GIT_PROXY_ENV,
  GITHUB_BROKER_STATUS_ENV
} from '../../shared/security/github-broker-contract'
import { toolFreeSession, type ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'
import type { GuardSandboxProfile } from './knotport-guard-binary'
import { getActiveAgentBrokerGitProxyPort } from './owner-control-socket-slot'
import { isSessionTainted } from './taint-policy'
import { injectSandboxAgentCapabilities } from './github-broker-scope'

export function restrictGithubBroker(
  sandbox: AgentSandboxLaunchOptions | undefined,
  readOnly: ReadOnlySessionMode | null
): AgentSandboxLaunchOptions | undefined {
  return sandbox && readOnly
    ? {
        ...sandbox,
        githubBrokerReadOnly: true,
        ...(toolFreeSession(readOnly) ? { githubBrokerScope: undefined } : {})
      }
    : sandbox
}

export function configureWorkspaceGithubBroker(
  input: AgentSandboxLaunchOptions,
  baseEnv: Record<string, string>,
  options: {
    agentBroker: string | null
    ownerSession: boolean
    platform: NodeJS.Platform
    profile: GuardSandboxProfile
    shimsEnabled: boolean
    allowSessionFallback?: boolean
  }
): { brokeredGithub: boolean; botIssueScope: boolean; ownerGhConfig: boolean } {
  const { agentBroker, ownerSession, platform, profile, shimsEnabled } = options
  const githubOwner =
    ownerSession &&
    input.principalKind !== 'automation' &&
    !input.blockOwnerHostWrites &&
    (!input.sessionId || !isSessionTainted(input.sessionId)) &&
    (!isBotGroupMemberSession(input.sessionId) || isActivePeopleOwnerTurn(input.sessionId))
  const botIssueScope =
    input.githubBrokerScope &&
    'repository' in input.githubBrokerScope &&
    Boolean(input.githubBrokerScope.botProjectId)
  const nativeGithubOnMacos =
    platform === 'darwin' &&
    process.env.KNOTPORT_GITHUB_BROKER === '0' &&
    !input.botId &&
    !input.githubWorkerDispatch &&
    !input.githubProjectUnattended
  const scope = input.githubBrokerScope
  const scopedWorker = Boolean(
    scope && 'repository' in scope && scope.workerDispatchId && input.githubWorkerAuthority
  )
  const useGithubBroker =
    githubOwner &&
    shimsEnabled &&
    !nativeGithubOnMacos &&
    !input.githubProjectUnattended &&
    (!input.githubWorkerDispatch || scopedWorker)
  const brokeredGithub = injectSandboxAgentCapabilities(
    baseEnv,
    ownerSession ? agentBroker : null,
    input,
    {
      enabled: useGithubBroker,
      writable: profile === 'workspace-yolo' && !input.githubBrokerReadOnly,
      allowSessionFallback: options.allowSessionFallback
    }
  )
  if (platform === 'darwin' && profile === 'read-only' && brokeredGithub) {
    // The new socket allowance is for the GitHub grant only.
    delete baseEnv[AGENT_CAPABILITY_TOKEN_ENV]
  }
  if (input.githubProjectUnattended) {
    delete baseEnv.GH_TOKEN
    delete baseEnv.GITHUB_TOKEN
    delete baseEnv.GH_ENTERPRISE_TOKEN
    delete baseEnv.GITHUB_ENTERPRISE_TOKEN
  }
  delete baseEnv[GITHUB_BROKER_STATUS_ENV]
  if (
    shimsEnabled &&
    (input.githubWorkerDispatch || input.githubProjectUnattended) &&
    !brokeredGithub
  ) {
    baseEnv[GITHUB_BROKER_STATUS_ENV] = 'unscoped'
  } else if (useGithubBroker) {
    baseEnv[GITHUB_BROKER_STATUS_ENV] = brokeredGithub
      ? 'ready'
      : input.githubBrokerScope
        ? 'offline'
        : input.botId
          ? 'bot-unscoped'
          : 'unscoped'
  }
  delete baseEnv[GITHUB_BROKER_GIT_PROXY_ENV]
  const githubGitProxyPort =
    brokeredGithub &&
    !botIssueScope &&
    input.githubBrokerScope &&
    'repository' in input.githubBrokerScope
      ? getActiveAgentBrokerGitProxyPort()
      : undefined
  if (githubGitProxyPort !== undefined) {
    baseEnv[GITHUB_BROKER_GIT_PROXY_ENV] = String(githubGitProxyPort)
  }
  return {
    brokeredGithub,
    botIssueScope: Boolean(botIssueScope),
    ownerGhConfig: githubOwner && nativeGithubOnMacos
  }
}
