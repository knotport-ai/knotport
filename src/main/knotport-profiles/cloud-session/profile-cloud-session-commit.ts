import type {
  KnotportProfileCloudSummary,
  KnotportProfileListState
} from '../../../shared/knotport-profiles/knotport-profiles'
import { hasAllowedOrgMembership } from '../../../shared/knotport-profiles/knotport-managed-auth-gate'
import { getManagedPolicyState } from '../managed-policy/managed-policy-state'
import type { KnotportCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import { revokeKnotportCloudSession } from '../cloud-auth/profile-cloud-client'
import {
  cloudConnectLinkEpoch,
  isCloudConnectAttemptSuperseded,
  markCloudConnectAttemptLinked
} from '../cloud-auth/profile-cloud-connect-attempts'
import { linkKnotportProfileToCloud } from '../cloud-auth/profile-cloud-index'
import { loadOrCreateProfileIndex, readProfileIndex } from '../profile-index-store'
import { getKnotportProfileIndexPath } from '../profile-storage-paths'
import type { KnotportCloudSessionExchangeResponse } from './profile-cloud-session-exchange'
import type {
  KnotportCloudSession,
  KnotportCloudSessionReadResult
} from './profile-cloud-session-store'
import {
  readCloudSession,
  restoreCloudSession,
  sessionFromExchange,
  signInCloudSession
} from './profile-cloud-session-owner'
import { upsertSavedKnotportAccount } from './saved-knotport-accounts-store'

export type CloudAccountTransition = {
  /** The profile receiving the account, captured when the sign-in started. */
  profileId: string
  nextUserId: string
  /** The profile's account before the change; null when it has none. */
  currentUserId: string | null
}

export type CloudSessionCommitGuards = {
  /** Aborted when the person cancels; checked after the exchange, before anything is saved. */
  signal?: AbortSignal
  /** Refuse memory-only and plaintext saves instead of falling back to them. */
  requireSealedStorage?: boolean
  /** A reason this account may not replace the current one (for example, links it does not own). */
  mayCommit?: (transition: CloudAccountTransition) => string | null
  /** The link epoch when the sign-in began; a sign-out or another sign-in since then cancels it. */
  expectedLinkEpoch?: number
}

export type CloudSessionCommitOutcome =
  | { status: 'committed'; list: KnotportProfileListState }
  | { status: 'cancelled' }
  | { status: 'refused'; error: string }

type CommitArgs = {
  config: KnotportCloudAuthConfig
  profileId: string
  userDataPath: string
  exchange: KnotportCloudSessionExchangeResponse
  guards?: CloudSessionCommitGuards
} & (
  | { attempt: number; secondary?: never; botWindowAdmission?: never }
  | { attempt?: never; secondary: true; botWindowAdmission?: string }
)

type InstalledResult = {
  outcome: CloudSessionCommitOutcome
  preserved?: { cloud: KnotportProfileCloudSummary; session: KnotportCloudSession }
}

/** Installs an exchanged session as the profile's account in one recoverable step: on any failure
 * the previous session stays (or is put back) and the unused new one is revoked. */
export async function commitExchangedCloudSession(
  args: CommitArgs
): Promise<CloudSessionCommitOutcome> {
  let outcome: CloudSessionCommitOutcome | undefined
  try {
    const installed = installExchangedSession(args)
    outcome = installed.outcome
    if (installed.outcome.status === 'committed' && !args.botWindowAdmission) {
      if (installed.preserved) {
        await upsertSavedKnotportAccount(args.profileId, args.userDataPath, {
          cloud: installed.preserved.cloud,
          session: installed.preserved.session,
          touchLastActive: false
        }).catch(() => undefined)
      }
      await upsertSavedKnotportAccount(args.profileId, args.userDataPath, {
        cloud: args.exchange.cloud,
        session: sessionFromExchange(args.exchange),
        touchLastActive: true,
        needsReconnect: false
      }).catch(() => undefined)
    }
    return outcome
  } catch (error) {
    return { status: 'refused', error: errorMessage(error) }
  } finally {
    if (outcome?.status !== 'committed') {
      revokeInBackground(args.config, sessionFromExchange(args.exchange))
    }
  }
}

function installExchangedSession(args: CommitArgs): InstalledResult {
  const { config, profileId, userDataPath, attempt, exchange, guards = {} } = args
  if (
    (attempt !== undefined && isCloudConnectAttemptSuperseded(attempt)) ||
    guards.signal?.aborted ||
    (guards.expectedLinkEpoch !== undefined && cloudConnectLinkEpoch() !== guards.expectedLinkEpoch)
  ) {
    return { outcome: { status: 'cancelled' } }
  }
  const managedState = getManagedPolicyState()
  if (managedState.status === 'invalid') {
    return {
      outcome: {
        status: 'refused',
        error: `This device has an invalid organization policy (${managedState.error}). Contact your IT administrator.`
      }
    }
  }
  if (
    managedState.status === 'active' &&
    !hasAllowedOrgMembership(
      exchange.organizations,
      exchange.cloud.activeOrgId,
      managedState.policy.allowedOrgIds
    )
  ) {
    return {
      outcome: {
        status: 'refused',
        error:
          'This device is managed by your organization. Sign in with an account belonging to an approved organization.'
      }
    }
  }
  const previousCloud = profileCloud(profileId, userDataPath)
  const refusal = guards.mayCommit?.({
    profileId,
    nextUserId: exchange.cloud.userId,
    currentUserId: previousCloud?.userId ?? null
  })
  if (refusal) {
    return { outcome: { status: 'refused', error: refusal } }
  }
  const replaced = readCloudSession(profileId, userDataPath)
  const previous = attributed(replaced, previousCloud)
  const switchingToDifferentAccount =
    previousCloud !== undefined && previousCloud.userId !== exchange.cloud.userId
  signInCloudSession(profileId, userDataPath, exchange, {
    requireSealed: guards.requireSealedStorage,
    botWindowAdmission: args.botWindowAdmission
  })
  let list: KnotportProfileListState
  try {
    list = linkKnotportProfileToCloud(profileId, exchange.cloud, userDataPath)
  } catch (error) {
    const published = readPublishedList(profileId, userDataPath, exchange.cloud)
    if (!published) {
      restoreCloudSession(profileId, userDataPath, previous)
      throw error
    }
    console.warn('[knotport-account] Account change finished with its cleanup pending')
    list = published
  }
  if (attempt !== undefined) {
    markCloudConnectAttemptLinked(attempt)
  }
  if (
    !switchingToDifferentAccount &&
    replaced.status === 'found' &&
    replaced.session.refreshToken !== exchange.refreshToken
  ) {
    revokeInBackground(config, replaced.session)
  }
  return {
    outcome: { status: 'committed', list },
    ...(switchingToDifferentAccount && previousCloud && previous.status === 'found'
      ? { preserved: { cloud: previousCloud, session: previous.session } }
      : {})
  }
}

function profileCloud(
  profileId: string,
  userDataPath: string
): KnotportProfileCloudSummary | undefined {
  const profile = loadOrCreateProfileIndex(userDataPath).profiles.find((p) => p.id === profileId)
  if (!profile) {
    throw new Error('unknown_knotport_profile')
  }
  return profile.cloud
}

function attributed(
  previous: KnotportCloudSessionReadResult,
  cloud: KnotportProfileCloudSummary | undefined
): KnotportCloudSessionReadResult {
  if (previous.status !== 'found' || previous.session.identity) {
    return previous
  }
  if (!cloud) {
    return { status: 'missing', persistence: 'none' }
  }
  const identity = { userId: cloud.userId, cloudProfileId: cloud.cloudProfileId }
  return { ...previous, session: { ...previous.session, identity } }
}

function readPublishedList(
  profileId: string,
  userDataPath: string,
  cloud: KnotportProfileCloudSummary
): KnotportProfileListState | null {
  try {
    const index = readProfileIndex(getKnotportProfileIndexPath(userDataPath))
    const linked = index?.profiles.find((profile) => profile.id === profileId)?.cloud
    return index &&
      linked?.userId === cloud.userId &&
      linked.cloudProfileId === cloud.cloudProfileId
      ? { activeProfileId: index.activeProfileId, profiles: index.profiles }
      : null
  } catch {
    return null
  }
}

function revokeInBackground(config: KnotportCloudAuthConfig, session: KnotportCloudSession): void {
  void Promise.resolve()
    .then(() => revokeKnotportCloudSession(config, session))
    .catch(() => console.warn('[knotport-account] Could not revoke an unused sign-in'))
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
