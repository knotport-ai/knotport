import type { KnotportCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import { isActiveManagedAuthBlocked } from '../cloud-auth/active-team-capabilities'
import { isKnotportCloudSignOutUnderWay } from '../cloud-auth/profile-cloud-sign-out-progress'
import type { ActiveKnotportProfileState } from '../profile-index-store'
import { knotportCloudSessionKey, type KnotportCloudSession } from './profile-cloud-session-store'
import { sessionBelongsToProfile } from './profile-cloud-session-identity'
import {
  isAmbiguousCloudRequestFailure,
  KnotportCloudRequestError,
  refreshKnotportCloudSession
} from '../cloud-auth/profile-cloud-client'
import type { KnotportCloudSessionExchangeResponse } from './profile-cloud-session-exchange'
import {
  AMBIGUOUS_REFRESH_REPLAY_DELAY_MS,
  AmbiguousRefreshReplayBlockedError,
  blocksAmbiguousRefreshReplay,
  forgetAmbiguousRefreshAttempt,
  recordAmbiguousRefreshAttempt
} from './profile-cloud-refresh-replay-guard'
import { knownHostInstallationId } from '../../runtime/hosts/platform-probe/host-descriptor'
import {
  commitCloudSessionRotation,
  readCloudSession,
  takeCloudSessionTicket,
  type CloudSessionTicket
} from './profile-cloud-session-owner'

/** What a caller needs the session for: a failed refresh is tried again only while somebody does. */
export type CloudSessionNeed = {
  /** False once the caller has stopped waiting for it. */
  isWanted?: () => boolean
  /** Nobody needs it once a sign-out has begun or a policy blocks this host, except the request that is
   *  part of that: the sign-out's own clean-up, or the one that can lift the policy. */
  partOf?: 'sign-out' | 'policy-refresh'
}

function isStillNeeded({ isWanted, partOf }: CloudSessionNeed): boolean {
  return (
    isWanted?.() !== false &&
    (partOf === 'sign-out' || !isKnotportCloudSignOutUnderWay()) &&
    (partOf === 'policy-refresh' || !isActiveManagedAuthBlocked())
  )
}

/** One refresh for everyone who needs the session at the time. */
type SharedRefresh = { task: Promise<KnotportCloudSession>; needs: CloudSessionNeed[] }

const inflightCloudSessionRefreshes = new Map<string, SharedRefresh>()

export class StaleCloudSessionMutationError extends Error {
  constructor() {
    super('stale_cloud_session_mutation')
  }
}

export function readSessionForAccount(active: ActiveKnotportProfileState, userDataPath: string) {
  const result = readCloudSession(active.profile.id, userDataPath)
  return result.status === 'found' && sessionBelongsToProfile(result.session, active.profile.cloud)
    ? result.session
    : null
}

type CloudSessionRefreshAttempt =
  | { status: 'refreshed'; response: KnotportCloudSessionExchangeResponse }
  | { status: 'rotated-elsewhere'; session: KnotportCloudSession }

function isRetryableCloudRefreshRejection(error: unknown): boolean {
  return error instanceof KnotportCloudRequestError && error.statusCode >= 500
}

async function attemptCloudSessionRefresh(
  key: string,
  config: KnotportCloudAuthConfig,
  active: ActiveKnotportProfileState,
  userDataPath: string,
  session: KnotportCloudSession,
  ticket: CloudSessionTicket,
  isNeeded: () => boolean
): Promise<CloudSessionRefreshAttempt> {
  // The per-install id the connector token is minted for, as this process last read it (share-list
  // reads and sign-in load it first); without one there is no wake token.
  const machineId = knownHostInstallationId(userDataPath)
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await refreshKnotportCloudSession(config, session, machineId)
      forgetAmbiguousRefreshAttempt(key)
      return { status: 'refreshed', response }
    } catch (error) {
      const ambiguous = isAmbiguousCloudRequestFailure(error)
      if (ambiguous) {
        recordAmbiguousRefreshAttempt(key, session.refreshToken)
      }
      if (attempt > 0 || (!ambiguous && !isRetryableCloudRefreshRejection(error))) {
        throw error
      }
      // An unanswered attempt may have rotated the token; replay it once while the server's
      // rotation grace still returns the successor, instead of after the grace treats it as reuse.
      if (ambiguous) {
        await new Promise((resolve) => setTimeout(resolve, AMBIGUOUS_REFRESH_REPLAY_DELAY_MS))
      }
      // Reuse concurrent rotations instead of replaying the now-spent token.
      const current = readSessionForAccount(active, userDataPath)
      if (
        !current ||
        takeCloudSessionTicket(active.profile.id, userDataPath).generation !== ticket.generation
      ) {
        throw new StaleCloudSessionMutationError()
      }
      if (current.refreshToken !== session.refreshToken) {
        return { status: 'rotated-elsewhere', session: current }
      }
      if (!isNeeded()) {
        throw error
      }
    }
  }
}

export async function refreshStoredCloudSession(
  config: KnotportCloudAuthConfig,
  active: ActiveKnotportProfileState,
  userDataPath: string,
  session: KnotportCloudSession,
  need: CloudSessionNeed = {}
): Promise<KnotportCloudSession> {
  // Single-flight rotating tokens: a duplicate POST can revoke the whole family.
  const key = knotportCloudSessionKey(active.profile.id, userDataPath)
  const ticket = takeCloudSessionTicket(active.profile.id, userDataPath)
  const inflightKey = `${key}\0${ticket.generation}`
  const current = readSessionForAccount(active, userDataPath)
  if (!current) {
    throw new StaleCloudSessionMutationError()
  }
  if (current.refreshToken !== session.refreshToken) {
    return current
  }
  const inflight = inflightCloudSessionRefreshes.get(inflightKey)
  if (inflight) {
    inflight.needs.push(need)
    return inflight.task
  }
  const needs = [need]
  const isNeeded = (): boolean => {
    const needed = needs.some(isStillNeeded)
    if (!needed) {
      // Whoever asks from now on gets a refresh of their own.
      inflightCloudSessionRefreshes.delete(inflightKey)
    }
    return needed
  }
  const task = (async () => {
    if (!active.profile.cloud) {
      throw new StaleCloudSessionMutationError()
    }
    if (blocksAmbiguousRefreshReplay(key, session.refreshToken)) {
      throw new AmbiguousRefreshReplayBlockedError()
    }
    const linked = active.profile.cloud
    const attempt = await attemptCloudSessionRefresh(
      key,
      config,
      active,
      userDataPath,
      session,
      ticket,
      isNeeded
    )
    if (attempt.status === 'rotated-elsewhere') {
      return attempt.session
    }
    const refreshed = attempt.response
    if (
      refreshed.cloud.userId !== linked.userId ||
      refreshed.cloud.cloudProfileId !== linked.cloudProfileId
    ) {
      throw new StaleCloudSessionMutationError()
    }
    const saved = commitCloudSessionRotation(
      active.profile.id,
      userDataPath,
      ticket,
      session,
      refreshed
    )
    if (!saved) {
      throw new StaleCloudSessionMutationError()
    }
    return saved
  })()
  inflightCloudSessionRefreshes.set(inflightKey, { task, needs })
  try {
    return await task
  } finally {
    if (inflightCloudSessionRefreshes.get(inflightKey)?.task === task) {
      inflightCloudSessionRefreshes.delete(inflightKey)
    }
  }
}

export function hasInFlightCloudSessionRefresh(key: string, generation: number): boolean {
  return inflightCloudSessionRefreshes.has(`${key}\0${generation}`)
}
