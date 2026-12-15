import { bindProjectGithubGrant } from './github-project-provider'
import type { Project } from '../../shared/project/project-types'
import type { Repo } from '../../shared/repository/repo-types'
import type { Bot } from '../../shared/bot-types'
import { botProjectGitHubIssueRepository } from '../../shared/bots/bot-project-context'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../shared/execution-host/execution-host'
import type { GitHubBrokerPrincipal } from './github-broker-auth'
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
import { bindGithubWorkerGrant, type GithubWorkerAuthority } from './github-worker-grant'
import { botOwnerGithubLaunch } from './github-bot-owner-turn'
import { isSessionTainted } from './taint-policy'
import {
  issueSessionCapabilityToken,
  verifySessionCapabilityToken,
  type GitHubCapabilityRepository
} from './session-capability-token'

export type GitHubBrokerRepositoryScope = GitHubCapabilityRepository & {
  remoteRepository?: string
  botProjectId?: string
  botGrantId?: string
  botTurnSpawnToken?: string
  workerDispatchId?: string
  projectGithubSpawnToken?: string
}

export type GitHubBrokerScope =
  | GitHubBrokerRepositoryScope
  | { repositories: GitHubCapabilityRepository[] }

type GithubBotProjectStore = {
  getProjects?: () => readonly Project[]
  getRepoForHost?: (repoId: string, hostId: ExecutionHostId) => Repo | undefined
}

export function githubBrokerScopeForBotHome(
  bot: Pick<Bot, 'projectId' | 'projectGitHubIssueRepo' | 'paused'> | null | undefined,
  store: GithubBotProjectStore
): GitHubBrokerRepositoryScope | undefined {
  const grant = bot?.projectGitHubIssueRepo
  if (!bot || !grant || bot.paused || grant.projectId !== bot.projectId) {
    return undefined
  }
  const project = store.getProjects?.().find((candidate) => candidate.id === grant.projectId)
  const repo = store.getRepoForHost?.(grant.repoId, LOCAL_EXECUTION_HOST_ID)
  if (!project || !repo || botProjectGitHubIssueRepository(project, repo) !== grant.repository) {
    return undefined
  }
  return {
    repository: grant.repository,
    account: repo.ghAccount?.user,
    botProjectId: project.id,
    botGrantId: grant.grantId ?? 'legacy'
  }
}

export function botHomeGithubGrantIsCurrent(
  principal: GitHubBrokerPrincipal,
  bot: Pick<Bot, 'id' | 'projectId' | 'projectGitHubIssueRepo' | 'paused'> | undefined,
  store: GithubBotProjectStore
): boolean {
  if (principal.principalKind !== 'bot' || bot?.id !== principal.botId) {
    return false
  }
  const current = githubBrokerScopeForBotHome(bot, store)
  return Boolean(
    current?.botProjectId &&
    current.botProjectId === principal.github.botProjectId &&
    current.botGrantId === principal.github.botGrantId &&
    current.repository === principal.github.repository &&
    current.account === principal.github.account
  )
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

export function workerRepositoryScope(
  repo: Repo | null | undefined,
  launch: { githubWorkerAuthority?: GithubWorkerAuthority } | undefined
): GitHubBrokerRepositoryScope | undefined {
  const authority = launch?.githubWorkerAuthority
  const scope = githubBrokerScopeForRepo(repo)
  return scope &&
    authority &&
    repo?.id === authority.repository.repoId &&
    scope.repository === authority.repository.repository &&
    scope.account === authority.repository.account &&
    authority.isCurrent()
    ? { ...scope, workerDispatchId: authority.dispatchId }
    : undefined
}

export function githubBrokerScopeForHome(repos: readonly Repo[]): GitHubBrokerScope {
  const repositories = new Map<string, GitHubCapabilityRepository>()
  for (const repo of repos) {
    if (getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID) {
      continue
    }
    const scope = githubBrokerScopeForRepo(repo)
    if (scope) {
      const { repository, account } = scope
      repositories.set(`${repository}:${account?.toLowerCase() ?? ''}`, { repository, account })
    }
  }
  return { repositories: [...repositories.values()] }
}

function injectGithubBrokerScope(
  env: Record<string, string>,
  scope: GitHubBrokerScope | undefined,
  sessionId: string | null | undefined,
  botId: string | null | undefined,
  writable: boolean,
  workerAuthority?: GithubWorkerAuthority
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
  const botProjectId = 'repository' in scope ? scope.botProjectId : undefined
  if (
    ('repositories' in scope &&
      (botId || parent.payload.principalKind !== 'worker' || parent.payload.botId !== sessionId)) ||
    (botProjectId && (parent.payload.principalKind !== 'bot' || parent.payload.botId !== botId))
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
      ...('repositories' in scope
        ? { repositories: scope.repositories }
        : {
            repository: scope.repository,
            account: scope.account,
            ...(botProjectId ? { botProjectId, botGrantId: scope.botGrantId } : {}),
            ...(scope.workerDispatchId ? { workerDispatchId: scope.workerDispatchId } : {})
          }),
      writable,
      parentTokenId: parent.payload.tokenId
    }
  })
  if ('repository' in scope && scope.botTurnSpawnToken) {
    const turn = botOwnerGithubLaunch(parent.payload.sessionId, scope.botTurnSpawnToken)
    if (!turn?.issueToken(token.payload.tokenId, parent.payload.tokenId)) {
      return
    }
  }
  if (
    'repository' in scope &&
    scope.workerDispatchId &&
    (!workerAuthority ||
      !bindGithubWorkerGrant(workerAuthority, scope, parent.payload, token.payload.tokenId))
  ) {
    return
  }
  if (
    'repository' in scope &&
    scope.projectGithubSpawnToken &&
    !bindProjectGithubGrant(
      parent.payload.sessionId,
      scope.projectGithubSpawnToken,
      token.payload.tokenId
    )
  ) {
    return
  }
  env[GITHUB_BROKER_TOKEN_ENV] = token.token
  if ('repository' in scope && !botProjectId) {
    env[GITHUB_BROKER_REPOSITORY_ENV] = scope.remoteRepository ?? scope.repository
  }
}

export function injectSandboxAgentCapabilities(
  env: Record<string, string>,
  endpoint: string | null,
  launch: {
    sessionId?: string | null
    botId?: string | null
    githubBrokerScope?: GitHubBrokerScope
    githubWorkerAuthority?: GithubWorkerAuthority
  },
  github: { enabled: boolean; writable: boolean; allowSessionFallback?: boolean }
): boolean {
  const { sessionId, botId } = launch
  if (
    github.allowSessionFallback !== false &&
    endpoint &&
    sessionId &&
    !env[AGENT_CAPABILITY_TOKEN_ENV]
  ) {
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
    botId,
    github.writable,
    launch.githubWorkerAuthority
  )
  if (endpoint && env[GITHUB_BROKER_TOKEN_ENV]) {
    env[AGENT_RPC_ENDPOINT_ENV] = endpoint
    return true
  }
  return false
}
