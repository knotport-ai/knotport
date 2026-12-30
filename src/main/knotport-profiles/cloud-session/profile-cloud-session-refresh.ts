import type { KnotportCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import type { ActiveKnotportProfileState } from '../profile-index-store'
import { knotportCloudSessionKey, type KnotportCloudSession } from './profile-cloud-session-store'
import { KnotportCloudRequestError } from '../cloud-auth/profile-cloud-client'
import {
  forgetAmbiguousRefreshAttempt,
  wasRefreshTokenAmbiguouslyAttempted
} from './profile-cloud-refresh-replay-guard'
import { emitKnotportCloudSessionInvalidated } from './profile-cloud-session-invalidation'
import { isCloudAccountDeleted, markProfileAccountDeleted } from './profile-cloud-account-deleted'
import { signOutRevokedCloudSession, takeCloudSessionTicket } from './profile-cloud-session-owner'
import {
  hasInFlightCloudSessionRefresh,
  readSessionForAccount,
  refreshStoredCloudSession,
  StaleCloudSessionMutationError,
  type CloudSessionNeed
} from './profile-cloud-session-rotation'

const CLOUD_SESSION_REFRESH_SKEW_MS = 60_000

export type FreshCloudSessionResult =
  | { status: 'found'; session: KnotportCloudSession }
  | { status: 'reconnect-required' }

export type CloudSessionOperationResult<T> =
  | { status: 'ok'; value: T }
  | { status: 'reconnect-required' }

function shouldRefreshCloudSession(session: KnotportCloudSession, now = Date.now()): boolean {
  return session.expiresAt <= now + CLOUD_SESSION_REFRESH_SKEW_MS
}

// A 403 is a permission answer, never an expired token, so only a 401 may force a refresh.
function isAccessTokenRejected(error: unknown): boolean {
  return error instanceof KnotportCloudRequestError && error.statusCode === 401
}

// An operation that keeps answering 401 must not rotate the token on every call.
const FORCED_REFRESH_BACKOFF_MS = 5 * 60_000
const lastForcedRefreshAt = new Map<string, { generation: number; at: number }>()

function takeForcedRefreshSlot(key: string, generation: number, now = Date.now()): boolean {
  const last = lastForcedRefreshAt.get(key)
  // A clock rollback must not stretch the backoff.
  if (
    last &&
    last.generation === generation &&
    now >= last.at &&
    now - last.at < FORCED_REFRESH_BACKOFF_MS
  ) {
    return false
  }
  lastForcedRefreshAt.set(key, { generation, at: now })
  return true
}

// Only the auth server's own verdict may discard a sign-in; proxies, outages and limits never do.
function isRefreshTokenRejected(error: unknown): boolean {
  return (
    error instanceof KnotportCloudRequestError &&
    error.statusCode === 401 &&
    error.errorCode === 'invalid_refresh_token'
  )
}

function clearCloudSessionIfUnchanged(
  profileId: string,
  userDataPath: string,
  failed: KnotportCloudSession,
  accountDeleted = false
): void {
  if (!signOutRevokedCloudSession(profileId, userDataPath, failed, { accountDeleted })) {
    return
  }
  forgetAmbiguousRefreshAttempt(knotportCloudSessionKey(profileId, userDataPath))
  if (accountDeleted) {
    // Kept for the account pane, which says why this profile is signed out.
    markProfileAccountDeleted(profileId)
  }
  // Invalidate the renderer’s cached Connected state immediately.
  emitKnotportCloudSessionInvalidated()
}

/** The service's verdict on a refresh: the sign-in or the whole account is gone. */
function endRejectedSignIn(
  error: unknown,
  profileId: string,
  userDataPath: string,
  failed: KnotportCloudSession
): boolean {
  const deleted = isCloudAccountDeleted(error)
  if (!deleted && !isRefreshTokenRejected(error)) {
    return false
  }
  if (!deleted) {
    warnIfPossibleRefreshReplay(profileId, userDataPath, failed)
  }
  clearCloudSessionIfUnchanged(profileId, userDataPath, failed, deleted)
  return true
}

// Distinguish genuine revocation from ambiguous refresh replay without logging tokens.
function warnIfPossibleRefreshReplay(
  profileId: string,
  userDataPath: string,
  failed: KnotportCloudSession
): void {
  const key = knotportCloudSessionKey(profileId, userDataPath)
  if (!wasRefreshTokenAmbiguouslyAttempted(key, failed.refreshToken)) {
    return
  }
  console.warn(
    '[knotport-cloud] knotport_cloud_refresh_possible_replay: refresh rejected 401 for a token whose earlier attempt never answered'
  )
}

export async function readFreshKnotportCloudSession(
  config: KnotportCloudAuthConfig,
  active: ActiveKnotportProfileState,
  userDataPath: string,
  need?: CloudSessionNeed
): Promise<FreshCloudSessionResult> {
  const session = readSessionForAccount(active, userDataPath)
  if (!session) {
    return { status: 'reconnect-required' }
  }
  if (!shouldRefreshCloudSession(session)) {
    return { status: 'found', session }
  }
  return forceRefreshKnotportCloudSession(config, active, userDataPath, session, need)
}

export async function forceRefreshKnotportCloudSession(
  config: KnotportCloudAuthConfig,
  active: ActiveKnotportProfileState,
  userDataPath: string,
  session: KnotportCloudSession,
  need?: CloudSessionNeed
): Promise<FreshCloudSessionResult> {
  const id = active.profile.id
  const { generation } = takeCloudSessionTicket(id, userDataPath)
  const isCurrent = () => takeCloudSessionTicket(id, userDataPath).generation === generation
  try {
    const refreshed = await refreshStoredCloudSession(config, active, userDataPath, session, need)
    return isCurrent() ? { status: 'found', session: refreshed } : { status: 'reconnect-required' }
  } catch (error) {
    if (
      !isCurrent() ||
      error instanceof StaleCloudSessionMutationError ||
      endRejectedSignIn(error, id, userDataPath, session)
    ) {
      return { status: 'reconnect-required' }
    }
    throw error
  }
}

export async function runWithFreshKnotportCloudSession<T>(
  config: KnotportCloudAuthConfig,
  active: ActiveKnotportProfileState,
  userDataPath: string,
  operation: (session: KnotportCloudSession) => Promise<T>,
  need?: CloudSessionNeed
): Promise<CloudSessionOperationResult<T>> {
  const { id } = active.profile
  const { generation } = takeCloudSessionTicket(id, userDataPath)
  const isCurrent = () => takeCloudSessionTicket(id, userDataPath).generation === generation
  const session = await readFreshKnotportCloudSession(config, active, userDataPath, need)
  if (session.status !== 'found' || !isCurrent()) {
    return { status: 'reconnect-required' }
  }
  try {
    const value = await operation(session.session)
    return isCurrent() ? { status: 'ok', value } : { status: 'reconnect-required' }
  } catch (error) {
    if (!isCurrent()) {
      return { status: 'reconnect-required' }
    }
    // A deleted account's token is refused for good: refreshing it would only be refused too.
    if (isCloudAccountDeleted(error)) {
      clearCloudSessionIfUnchanged(active.profile.id, userDataPath, session.session, true)
      return { status: 'reconnect-required' }
    }
    if (!isAccessTokenRejected(error)) {
      throw error
    }
    const refreshed = await refreshAfterRejectedAccessToken(
      config,
      active,
      userDataPath,
      session.session,
      need
    )
    if (!isCurrent()) {
      return { status: 'reconnect-required' }
    }
    if (refreshed.status === 'skipped') {
      throw error
    }
    if (refreshed.status !== 'found') {
      return { status: 'reconnect-required' }
    }
    // The auth server just accepted this session, so a second rejection is the operation's error.
    try {
      const value = await operation(refreshed.session)
      return isCurrent() ? { status: 'ok', value } : { status: 'reconnect-required' }
    } catch (retryError) {
      if (!isCurrent()) {
        return { status: 'reconnect-required' }
      }
      throw retryError
    }
  }
}

/**
 * After a 401 for `session`'s access token: reuses a rotation that already happened or is in
 * flight, else starts one at most once per backoff per session, shared by every caller.
 */
export async function refreshAfterRejectedAccessToken(
  config: KnotportCloudAuthConfig,
  active: ActiveKnotportProfileState,
  userDataPath: string,
  session: KnotportCloudSession,
  need?: CloudSessionNeed
): Promise<FreshCloudSessionResult | { status: 'skipped' }> {
  const { id } = active.profile
  const { generation } = takeCloudSessionTicket(id, userDataPath)
  const key = knotportCloudSessionKey(id, userDataPath)
  const stored = readSessionForAccount(active, userDataPath)
  if (!stored) {
    return { status: 'reconnect-required' }
  }
  const rotatedSince = stored.refreshToken !== session.refreshToken
  if (
    !rotatedSince &&
    !hasInFlightCloudSessionRefresh(key, generation) &&
    !takeForcedRefreshSlot(key, generation)
  ) {
    return { status: 'skipped' }
  }
  return await forceRefreshKnotportCloudSession(config, active, userDataPath, session, need)
}
