import { projectGithubGrantIsCurrent } from './github-project-provider'
import { githubWorkerGrantIsCurrent } from './github-worker-grant'
import { isSessionTainted } from './taint-policy'
import {
  verifySessionCapabilityToken,
  type GitHubCapabilityRepository,
  type SessionCapabilityTokenPayload
} from './session-capability-token'

type GitHubBrokerGrant = SessionCapabilityTokenPayload & {
  github: NonNullable<SessionCapabilityTokenPayload['github']>
}

export type GitHubBrokerPrincipal = GitHubBrokerGrant & {
  github: GitHubCapabilityRepository & {
    botProjectId?: string
    botGrantId?: string
    workerDispatchId?: string
  }
}

export function githubBrokerGrant(token: string | undefined): GitHubBrokerGrant | null {
  const verified = verifySessionCapabilityToken(token)
  if (!verified.ok) {
    return null
  }
  const { payload } = verified
  if (
    !payload.github ||
    payload.actsFor !== 'owner' ||
    payload.principalKind === 'automation' ||
    ('repositories' in payload.github &&
      (payload.principalKind !== 'worker' || payload.botId !== payload.sessionId)) ||
    payload.tainted ||
    isSessionTainted(payload.sessionId) ||
    !githubWorkerGrantIsCurrent(payload) ||
    ('repository' in payload.github &&
      !payload.github.botProjectId &&
      !payload.github.workerDispatchId &&
      !projectGithubGrantIsCurrent(payload.sessionId, payload.tokenId))
  ) {
    return null
  }
  return { ...payload, github: payload.github }
}

export function githubBrokerPrincipal(token: string | undefined): GitHubBrokerPrincipal | null {
  const grant = githubBrokerGrant(token)
  if (!grant || 'repositories' in grant.github) {
    return null
  }
  return { ...grant, github: grant.github }
}

export function githubGitTransportPrincipal(
  token: string | undefined
): GitHubBrokerPrincipal | null {
  const principal = githubBrokerPrincipal(token)
  return principal?.github.botProjectId ? null : principal
}

export function auditGithubBrokerUse(
  principal: { sessionId: string; github: { repository?: string } } | null,
  operation: string,
  outcome: string
): void {
  console.info(
    '[github-broker]',
    JSON.stringify({
      operation,
      host: 'github.com',
      repository: principal?.github.repository,
      session: principal?.sessionId,
      outcome
    })
  )
}
