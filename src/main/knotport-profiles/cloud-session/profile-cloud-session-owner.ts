import type {
  KnotportCloudCapabilities,
  KnotportCloudOrgSummary,
  KnotportProfileCloudSummary,
  KnotportProfileListState
} from '../../../shared/knotport-profiles/knotport-profiles'
import {
  linkKnotportProfileToCloud,
  unlinkKnotportProfileFromCloud
} from '../cloud-auth/profile-cloud-index'
import { getKnotportProfileListState, loadOrCreateProfileIndex } from '../profile-index-store'
import {
  rotatedCloudSessionTokens,
  sessionFromExchange,
  type KnotportCloudSessionExchangeResponse
} from './profile-cloud-session-exchange'
import {
  clearKnotportCloudSession,
  flushUnsavedKnotportCloudSessions,
  knotportCloudSessionKey,
  readKnotportCloudSession,
  readStoredKnotportCloudSessionAsync,
  saveKnotportCloudSession,
  type KnotportCloudSession,
  type KnotportCloudSessionReadResult
} from './profile-cloud-session-store'
import {
  markSavedKnotportAccountNeedsReconnect,
  removeSavedKnotportAccount,
  syncSavedKnotportAccountSession
} from './saved-knotport-accounts-store'

export { sessionFromExchange } from './profile-cloud-session-exchange'

// All session reads/writes pass through this owner; callers request changes instead of replacing state.

type SessionOwnerState = {
  // Sign-in/out fences older in-flight changes.
  generation: number
  // Org changes invalidate old metadata replies, but their rotated tokens must still land.
  linkVersion: number
  // Ignore disk after sign-out even if deletion failed.
  signedOut: boolean
}

export type CloudSessionTicket = { generation: number; linkVersion: number }

export type CloudSessionServerReply = {
  cloud?: KnotportProfileCloudSummary
  organizations?: KnotportCloudOrgSummary[]
  capabilities: KnotportCloudCapabilities
}

const owners = new Map<string, SessionOwnerState>()

function ownerOf(profileId: string, userDataPath: string): SessionOwnerState {
  const key = knotportCloudSessionKey(profileId, userDataPath)
  let owner = owners.get(key)
  if (!owner) {
    owner = { generation: 0, linkVersion: 0, signedOut: false }
    owners.set(key, owner)
  }
  return owner
}

function isSameOrgAsLink(
  profileId: string,
  userDataPath: string,
  cloud: KnotportProfileCloudSummary
): boolean {
  const linked = loadOrCreateProfileIndex(userDataPath).profiles.find(
    (profile) => profile.id === profileId
  )?.cloud
  return (linked?.activeOrgId ?? '') === (cloud.activeOrgId ?? '')
}

function relink(
  owner: SessionOwnerState,
  profileId: string,
  userDataPath: string,
  cloud: KnotportProfileCloudSummary
): KnotportProfileListState {
  const orgChanged = !isSameOrgAsLink(profileId, userDataPath, cloud)
  const list = linkKnotportProfileToCloud(profileId, cloud, userDataPath)
  if (orgChanged) {
    owner.linkVersion++
  }
  return list
}

export function readCloudSession(
  profileId: string,
  userDataPath: string,
  options?: { diskOnly: true }
): KnotportCloudSessionReadResult {
  if (ownerOf(profileId, userDataPath).signedOut) {
    return { status: 'missing', persistence: 'none' }
  }
  return readKnotportCloudSession(profileId, userDataPath, options)
}

export async function readCloudSessionAsync(
  profileId: string,
  userDataPath: string
): Promise<KnotportCloudSessionReadResult> {
  const owner = ownerOf(profileId, userDataPath)
  while (!owner.signedOut) {
    const generation = owner.generation
    const result = await readStoredKnotportCloudSessionAsync(
      profileId,
      userDataPath,
      () => owner.generation === generation
    )
    if (result && owner.generation === generation) {
      return result
    }
  }
  return { status: 'missing', persistence: 'none' }
}

/** Take before requests whose replies mutate the session. */
export function takeCloudSessionTicket(
  profileId: string,
  userDataPath: string
): CloudSessionTicket {
  const owner = ownerOf(profileId, userDataPath)
  return { generation: owner.generation, linkVersion: owner.linkVersion }
}

/** `requireSealed` refuses memory-only and plaintext saves instead of falling back. */
export function signInCloudSession(
  profileId: string,
  userDataPath: string,
  exchange: KnotportCloudSessionExchangeResponse,
  options: { requireSealed?: boolean; botWindowAdmission?: string } = {}
): void {
  const session = sessionFromExchange(exchange, options.botWindowAdmission)
  saveKnotportCloudSession(profileId, userDataPath, session, options)
  invalidateCloudSessionChanges(profileId, userDataPath)
  ownerOf(profileId, userDataPath).signedOut = false
}

/** Puts back the session an unfinished account change replaced; with none, signs out. */
export function restoreCloudSession(
  profileId: string,
  userDataPath: string,
  previous: KnotportCloudSessionReadResult
): void {
  if (previous.status === 'found') {
    try {
      saveKnotportCloudSession(profileId, userDataPath, previous.session)
      invalidateCloudSessionChanges(profileId, userDataPath)
      ownerOf(profileId, userDataPath).signedOut = false
      return
    } catch {
      // The replacement's identity stamp keeps it from being used as the profile's account.
    }
  }
  signOutCloudSession(profileId, userDataPath)
}

export function invalidateCloudSessionChanges(profileId: string, userDataPath: string): void {
  const owner = ownerOf(profileId, userDataPath)
  owner.generation++
  owner.linkVersion++
}

export function markCloudSessionOwnerSignedIn(profileId: string, userDataPath: string): void {
  invalidateCloudSessionChanges(profileId, userDataPath)
  ownerOf(profileId, userDataPath).signedOut = false
}

export function markCloudSessionOwnerSignedOut(profileId: string, userDataPath: string): void {
  invalidateCloudSessionChanges(profileId, userDataPath)
  ownerOf(profileId, userDataPath).signedOut = true
}

export function signOutCloudSession(profileId: string, userDataPath: string): void {
  invalidateCloudSessionChanges(profileId, userDataPath)
  ownerOf(profileId, userDataPath).signedOut = true
  try {
    clearKnotportCloudSession(profileId, userDataPath)
  } catch {
    // `signedOut` already hides the file, so a revoked token is never read back.
  }
}

// Clear only the token that failed; losing refresh racers must not erase the winner’s session. A
// deleted account also unlinks the profile, as an ordinary sign-out does.
export function signOutRevokedCloudSession(
  profileId: string,
  userDataPath: string,
  failed: KnotportCloudSession,
  { accountDeleted = false }: { accountDeleted?: boolean } = {}
): boolean {
  const current = readCloudSession(profileId, userDataPath)
  if (current.status === 'found' && current.session.refreshToken !== failed.refreshToken) {
    return false
  }
  // An unreadable token may differ from the failed one, so deletion is unsafe.
  if (current.status === 'unreadable') {
    return false
  }
  const failedUserId = failed.identity?.userId
  signOutCloudSession(profileId, userDataPath)
  if (accountDeleted) {
    if (failedUserId) {
      void removeSavedKnotportAccount(profileId, userDataPath, failedUserId)
    }
    unlinkKnotportProfileFromCloud(profileId, userDataPath)
  } else if (failedUserId) {
    void markSavedKnotportAccountNeedsReconnect(profileId, userDataPath, failedUserId)
  }
  return true
}

/** Save rotated tokens unless signed out/replaced: retaining spent tokens can revoke the family.
 * Apply org metadata only if the link has not moved; persist tokens before the best-effort link. */
export function commitCloudSessionRotation(
  profileId: string,
  userDataPath: string,
  ticket: CloudSessionTicket,
  spent: KnotportCloudSession,
  rotated: KnotportCloudSessionExchangeResponse
): KnotportCloudSession | null {
  const owner = ownerOf(profileId, userDataPath)
  const current = readCloudSession(profileId, userDataPath)
  if (
    owner.generation !== ticket.generation ||
    current.status !== 'found' ||
    current.session.refreshToken !== spent.refreshToken
  ) {
    return null
  }
  const tokens = rotatedCloudSessionTokens(current.session, rotated)
  const linkUnmoved = owner.linkVersion === ticket.linkVersion
  const next = linkUnmoved
    ? {
        ...tokens,
        botWindowAdmission: current.session.botWindowAdmission,
        botWindowRepresentation: current.session.botWindowRepresentation,
        organizations: rotated.organizations,
        capabilities: rotated.capabilities,
        identity: current.session.identity
      }
    : { ...current.session, ...tokens }
  saveKnotportCloudSession(profileId, userDataPath, next, {
    spentOnFailure: true,
    requireSealed: current.session.botWindowAdmission !== undefined
  })
  if (next.identity?.userId && !next.botWindowAdmission) {
    void syncSavedKnotportAccountSession(
      profileId,
      userDataPath,
      next.identity.userId,
      next,
      linkUnmoved ? rotated.cloud : undefined
    )
  }
  if (linkUnmoved) {
    try {
      relink(owner, profileId, userDataPath, rotated.cloud)
    } catch {
      // The tokens are saved; the link is retried by the next refresh or org change.
    }
  }
  return next
}

// Move the org link before requesting so in-flight refreshes cannot restore the old org.
export function beginCloudSessionRelink(
  profileId: string,
  userDataPath: string
): CloudSessionTicket {
  ownerOf(profileId, userDataPath).linkVersion++
  return takeCloudSessionTicket(profileId, userDataPath)
}

function commitServerReply(
  profileId: string,
  userDataPath: string,
  ticket: CloudSessionTicket,
  reply: CloudSessionServerReply,
  acceptsSameOrg: boolean
): KnotportProfileListState | null {
  const owner = ownerOf(profileId, userDataPath)
  const current = readCloudSession(profileId, userDataPath)
  const linkMoved =
    owner.linkVersion !== ticket.linkVersion &&
    !(acceptsSameOrg && reply.cloud && isSameOrgAsLink(profileId, userDataPath, reply.cloud))
  if (owner.generation !== ticket.generation || current.status !== 'found' || linkMoved) {
    return null
  }
  const updatedSession = {
    ...current.session,
    organizations: reply.organizations ?? current.session.organizations,
    capabilities: reply.capabilities
  }
  saveKnotportCloudSession(profileId, userDataPath, updatedSession)
  if (updatedSession.identity?.userId) {
    void syncSavedKnotportAccountSession(
      profileId,
      userDataPath,
      updatedSession.identity.userId,
      updatedSession,
      reply.cloud
    )
  }
  return reply.cloud
    ? relink(owner, profileId, userDataPath, reply.cloud)
    : getKnotportProfileListState(userDataPath)
}

/** Leave tokens untouched; an already-selected org still counts as committed. */
export function commitCloudSessionRelink(
  profileId: string,
  userDataPath: string,
  ticket: CloudSessionTicket,
  reply: CloudSessionServerReply
): KnotportProfileListState | null {
  return commitServerReply(profileId, userDataPath, ticket, reply, true)
}

/** Refuse capability replies if the org link moved after the ticket. */
export function commitCloudSessionCapabilities(
  profileId: string,
  userDataPath: string,
  ticket: CloudSessionTicket,
  reply: CloudSessionServerReply
): KnotportProfileListState | null {
  return commitServerReply(profileId, userDataPath, ticket, reply, false)
}

export function flushUnsavedCloudSessions(): void {
  flushUnsavedKnotportCloudSessions()
}
