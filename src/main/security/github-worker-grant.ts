import {
  sessionCapabilityTokens,
  type SessionCapabilityTokenPayload,
  type GitHubCapabilityRepository
} from './session-capability-token'
import type { GitHubBrokerRepositoryScope } from './github-broker-scope'

export type GithubWorkerRepository = GitHubCapabilityRepository & { repoId: string }

export type GithubWorkerAuthority = {
  dispatchId: string
  repository: GithubWorkerRepository
  isCurrent: () => boolean
}

type WorkerLease = GithubWorkerAuthority & {
  parent: SessionCapabilityTokenPayload
  tokenId: string
}
const leases = new Map<string, WorkerLease>()
const activeDispatchLeases = new Map<string, WorkerLease>()
const parentLeases = new Map<string, WorkerLease>()
const managedSessions = new Set<string>()

export function markGithubManagedWorker(sessionId: string): void {
  managedSessions.add(sessionId)
}

export function requiresGithubWorkerAuthority(sessionId: string): boolean {
  return sessionId.startsWith('ctx_') || managedSessions.has(sessionId)
}

function currentLease(lease: WorkerLease): boolean {
  if (activeDispatchLeases.get(lease.dispatchId) !== lease) {
    return false
  }
  try {
    if (!sessionCapabilityTokens.expiredOrRevoked(lease.parent) && lease.isCurrent()) {
      return true
    }
  } catch {
    // The dispatch or repository can no longer be verified.
  }
  forgetLease(lease)
  return false
}

function forgetLease(lease: WorkerLease): void {
  leases.delete(lease.tokenId)
  parentLeases.delete(lease.parent.tokenId)
  if (activeDispatchLeases.get(lease.dispatchId) === lease) {
    activeDispatchLeases.delete(lease.dispatchId)
  }
}

export function bindGithubWorkerGrant(
  authority: GithubWorkerAuthority,
  scope: GitHubBrokerRepositoryScope,
  parent: SessionCapabilityTokenPayload,
  tokenId: string
): boolean {
  const repository = authority.repository
  if (
    parent.principalKind !== 'worker' ||
    parent.actsFor !== 'owner' ||
    authority.dispatchId !== scope.workerDispatchId ||
    repository.repository !== scope.repository ||
    repository.account !== scope.account
  ) {
    return false
  }
  markGithubManagedWorker(parent.sessionId)
  const lease = { ...authority, parent, tokenId }
  const previous = activeDispatchLeases.get(lease.dispatchId)
  if (previous) {
    forgetLease(previous)
  }
  activeDispatchLeases.set(lease.dispatchId, lease)
  if (!currentLease(lease)) {
    return false
  }
  leases.set(tokenId, lease)
  parentLeases.set(parent.tokenId, lease)
  return true
}

export function githubWorkerGrantIsCurrent(payload: SessionCapabilityTokenPayload): boolean {
  const scope = payload.github
  if (!scope?.workerDispatchId) {
    return !requiresGithubWorkerAuthority(payload.sessionId)
  }
  const lease = leases.get(payload.tokenId)
  return Boolean(
    lease &&
    lease.parent.sessionId === payload.sessionId &&
    lease.dispatchId === scope.workerDispatchId &&
    lease.repository.repository === scope.repository &&
    lease.repository.account === scope.account &&
    currentLease(lease)
  )
}

export function delegatedGithubWorkerAuthority(
  parent: SessionCapabilityTokenPayload
): GithubWorkerAuthority | undefined {
  const lease = parentLeases.get(parent.tokenId)
  if (lease?.parent.sessionId !== parent.sessionId || !currentLease(lease)) {
    return undefined
  }
  return { ...lease, isCurrent: () => currentLease(lease) }
}
