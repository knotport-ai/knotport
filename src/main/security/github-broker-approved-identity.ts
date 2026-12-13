import { createHash } from 'node:crypto'
import type { WriteApprovalRequest } from '../../shared/context-adapters/types'
import { githubBrokerPrincipal } from './github-broker-auth'
import { readCachedGithubBrokerCredential } from './github-broker-credentials'

const PROOF_TTL_MS = 30_000
const PROOF_LIMIT = 128
const identities = new Map<
  string,
  { workspaceToken: string; credentialHash: string; account: string; expiresAt: number }
>()

export function rememberGithubMergeIdentity(
  approval: WriteApprovalRequest,
  workspaceToken: string,
  credential: string
): void {
  if (!approval.accountId) {
    return
  }
  const now = Date.now()
  for (const [id, identity] of identities) {
    if (identity.expiresAt <= now || identities.size >= PROOF_LIMIT) {
      identities.delete(id)
    }
  }
  identities.set(approval.id, {
    workspaceToken,
    credentialHash: createHash('sha256').update(credential).digest('hex'),
    account: approval.accountId,
    expiresAt: now + PROOF_TTL_MS
  })
}

export async function reuseGithubMergeIdentity(
  approval: WriteApprovalRequest,
  repository: string
): Promise<string | undefined> {
  const identity = identities.get(approval.id)
  identities.delete(approval.id)
  if (!identity || identity.expiresAt <= Date.now() || identity.account !== approval.accountId) {
    return
  }
  const principal = githubBrokerPrincipal(identity.workspaceToken)
  if (
    !principal?.github.writable ||
    principal.botId !== approval.botId ||
    principal.github.repository !== repository
  ) {
    return
  }
  const cached = readCachedGithubBrokerCredential(principal)
  const credential = await cached
  if (
    credential &&
    createHash('sha256').update(credential).digest('hex') === identity.credentialHash &&
    identity.expiresAt > Date.now() &&
    cached === readCachedGithubBrokerCredential(principal) &&
    githubBrokerPrincipal(identity.workspaceToken)?.github.writable
  ) {
    return credential
  }
  return undefined
}
