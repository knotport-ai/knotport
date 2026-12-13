import type { Repo } from '../../shared/repository/repo-types'
import { isAbsolute, join } from 'node:path'
import {
  GITHUB_BROKER_REPOSITORY_ENV,
  GITHUB_BROKER_TOKEN_ENV,
  githubBrokerRepository
} from '../../shared/security/github-broker-contract'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../shared/security/agent-capability-env'
import { isSessionTainted } from './taint-policy'
import {
  issueSessionCapabilityToken,
  verifySessionCapabilityToken
} from './session-capability-token'

export type GitHubBrokerRepositoryScope = {
  repository: string
  remoteRepository?: string
  account?: string
}

export function githubCredentialFiles(env: Readonly<Record<string, string | undefined>>): string[] {
  const directories = [env.GH_CONFIG_DIR, env.XDG_CONFIG_HOME && join(env.XDG_CONFIG_HOME, 'gh')]
  return directories.flatMap((dir) => (dir && isAbsolute(dir) ? [join(dir, 'hosts.yml')] : []))
}

export function githubBrokerScopeForRepo(
  repo: Repo | null | undefined
): GitHubBrokerRepositoryScope | undefined {
  const key = repo?.gitRemoteIdentity?.canonicalKey
  const prefix = 'github.com/'
  const remoteRepository = key?.startsWith(prefix) ? key.slice(prefix.length) : undefined
  const repository = githubBrokerRepository(remoteRepository)
  if (!repository || (repo?.ghAccount && repo.ghAccount.host !== 'github.com')) {
    return undefined
  }
  return {
    repository,
    remoteRepository,
    ...(repo?.ghAccount ? { account: repo.ghAccount.user } : {})
  }
}

function injectGithubBrokerScope(
  env: Record<string, string>,
  scope: GitHubBrokerRepositoryScope | undefined,
  sessionId: string | null | undefined,
  writable: boolean
): void {
  delete env[GITHUB_BROKER_TOKEN_ENV]
  delete env[GITHUB_BROKER_REPOSITORY_ENV]
  const parent = verifySessionCapabilityToken(env[AGENT_CAPABILITY_TOKEN_ENV])
  if (
    !scope ||
    !parent.ok ||
    parent.payload.github ||
    parent.payload.sessionId !== sessionId ||
    parent.payload.principalKind === 'automation' ||
    parent.payload.actsFor !== 'owner' ||
    parent.payload.tainted ||
    isSessionTainted(parent.payload.sessionId)
  ) {
    return
  }
  const ttlMs = parent.payload.expiresAt - Date.now()
  if (ttlMs <= 0) {
    return
  }
  const token = issueSessionCapabilityToken({
    actsFor: 'owner',
    sessionId: parent.payload.sessionId,
    principalKind: parent.payload.principalKind,
    botId: parent.payload.botId,
    ttlMs,
    github: {
      repository: scope.repository,
      account: scope.account,
      writable,
      parentTokenId: parent.payload.tokenId
    }
  })
  env[GITHUB_BROKER_TOKEN_ENV] = token.token
  env[GITHUB_BROKER_REPOSITORY_ENV] = scope.remoteRepository ?? scope.repository
}

export function injectSandboxAgentCapabilities(
  env: Record<string, string>,
  endpoint: string | null,
  launch: {
    sessionId?: string | null
    botId?: string | null
    githubBrokerScope?: GitHubBrokerRepositoryScope
  },
  github: { enabled: boolean; writable: boolean }
): boolean {
  const { sessionId, botId } = launch
  if (endpoint && sessionId && !env[AGENT_CAPABILITY_TOKEN_ENV]) {
    const { token } = issueSessionCapabilityToken({
      principalKind: botId ? 'bot' : 'worker',
      botId: botId ?? sessionId,
      sessionId,
      actsFor: 'owner',
      sessionToolsOnly: true
    })
    env[AGENT_CAPABILITY_TOKEN_ENV] = token
    env[AGENT_RPC_ENDPOINT_ENV] = endpoint
  }
  injectGithubBrokerScope(
    env,
    endpoint && github.enabled ? launch.githubBrokerScope : undefined,
    sessionId,
    github.writable
  )
  if (endpoint && env[GITHUB_BROKER_TOKEN_ENV]) {
    env[AGENT_RPC_ENDPOINT_ENV] = endpoint
    return true
  }
  return false
}
