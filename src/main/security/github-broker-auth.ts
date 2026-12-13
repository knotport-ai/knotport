import { isSessionTainted } from './taint-policy'
import {
  verifySessionCapabilityToken,
  type SessionCapabilityTokenPayload
} from './session-capability-token'

export type GitHubBrokerPrincipal = SessionCapabilityTokenPayload & {
  github: NonNullable<SessionCapabilityTokenPayload['github']>
}

export function githubBrokerPrincipal(token: string | undefined): GitHubBrokerPrincipal | null {
  const verified = verifySessionCapabilityToken(token)
  if (!verified.ok) {
    return null
  }
  const { payload } = verified
  if (
    !payload.github ||
    payload.actsFor !== 'owner' ||
    payload.principalKind === 'automation' ||
    payload.tainted ||
    isSessionTainted(payload.sessionId)
  ) {
    return null
  }
  return { ...payload, github: payload.github }
}

export function auditGithubBrokerUse(
  principal: GitHubBrokerPrincipal | null,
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
