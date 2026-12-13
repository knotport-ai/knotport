import type {
  KnotportProfileAuthStatus,
  KnotportProfileCloudSummary,
  KnotportProfileListState
} from '../../../shared/knotport-profiles/knotport-profiles'
import {
  evaluateManagedAuthGate,
  hasAllowedOrgMembership
} from '../../../shared/knotport-profiles/knotport-managed-auth-gate'
import {
  forgetProfileAccountDeleted,
  wasProfileAccountDeleted
} from '../cloud-session/profile-cloud-account-deleted'
import { sessionBelongsToProfile } from '../cloud-session/profile-cloud-session-identity'
import {
  getKnotportCloudSessionPath,
  peekMemoryKnotportCloudSession,
  type KnotportCloudSessionReadResult
} from '../cloud-session/profile-cloud-session-store'
import {
  readProfileIndexAsync,
  readSealedSessionAsync,
  writeProfileIndexAsync
} from '../cloud-session/saved-knotport-accounts-files'
import {
  readSavedKnotportAccountRecords,
  readSavedKnotportAccountSession,
  type PersistedSavedKnotportAccountRecord
} from '../cloud-session/saved-knotport-accounts-store'
import { getManagedPolicyState } from '../managed-policy/managed-policy-state'
import {
  getKnotportCloudAuthConfig,
  isKnotportCloudDevAuthEnabled
} from './profile-cloud-auth-config'

function withManagedGate(status: KnotportProfileAuthStatus): KnotportProfileAuthStatus {
  const managedGate = evaluateManagedAuthGate(getManagedPolicyState(), status)
  return managedGate ? { ...status, managedGate } : status
}

export function managedPolicyRefusal(
  organizations: Parameters<typeof hasAllowedOrgMembership>[0],
  activeOrgId: string | undefined
): string | null {
  const managedState = getManagedPolicyState()
  if (managedState.status === 'invalid') {
    return `This device has an invalid organization policy (${managedState.error}). Contact your IT administrator.`
  }
  if (
    managedState.status === 'active' &&
    !hasAllowedOrgMembership(organizations, activeOrgId, managedState.policy.allowedOrgIds)
  ) {
    return 'This device is managed by your organization. Sign in with an account belonging to an approved organization.'
  }
  return null
}

export async function readCurrentActiveSessionAsync(
  profileId: string,
  userDataPath: string
): Promise<KnotportCloudSessionReadResult> {
  return (
    peekMemoryKnotportCloudSession(profileId, userDataPath) ??
    (await readSealedSessionAsync(
      getKnotportCloudSessionPath(profileId, userDataPath),
      `${userDataPath}\0${profileId}\0active`
    ))
  )
}

export async function buildAuthStatusAsync(userDataPath: string): Promise<{
  profileId: string
  currentCloud: KnotportProfileCloudSummary | undefined
  auth: KnotportProfileAuthStatus
  list: KnotportProfileListState
}> {
  const index = await readProfileIndexAsync(userDataPath)
  const profile =
    index.profiles.find((entry) => entry.id === index.activeProfileId) ?? index.profiles[0]!
  const configState = getKnotportCloudAuthConfig()
  const devAuth = isKnotportCloudDevAuthEnabled()
  const configured = configState.configured || devAuth
  const list = { activeProfileId: index.activeProfileId, profiles: index.profiles }
  if (!profile.cloud) {
    return {
      profileId: profile.id,
      currentCloud: undefined,
      list,
      auth: withManagedGate({
        activeProfileId: profile.id,
        configured,
        state: configured ? 'local' : 'unconfigured',
        persistence: 'none',
        setupMessage: configured ? undefined : configState.setupMessage,
        ...(wasProfileAccountDeleted(profile.id)
          ? { signedOutReason: 'account-deleted' as const }
          : {})
      })
    }
  }
  const session = await readCurrentActiveSessionAsync(profile.id, userDataPath)
  if (!configured) {
    return {
      profileId: profile.id,
      currentCloud: profile.cloud,
      list,
      auth: withManagedGate({
        activeProfileId: profile.id,
        configured: false,
        state: 'unconfigured',
        persistence: session.status === 'found' ? session.persistence : 'none',
        cloud: profile.cloud,
        credentialError:
          session.status === 'decrypt-failed' || session.status === 'unreadable'
            ? session.error
            : undefined,
        setupMessage: configState.setupMessage
      })
    }
  }
  if (session.status === 'found' && sessionBelongsToProfile(session.session, profile.cloud)) {
    return {
      profileId: profile.id,
      currentCloud: profile.cloud,
      list,
      auth: withManagedGate({
        activeProfileId: profile.id,
        configured,
        state: 'connected',
        persistence: session.persistence,
        cloud: profile.cloud,
        organizations: session.session.organizations,
        capabilities: session.session.capabilities
      })
    }
  }
  return {
    profileId: profile.id,
    currentCloud: profile.cloud,
    list,
    auth: withManagedGate({
      activeProfileId: profile.id,
      configured,
      state: 'reconnect-required',
      persistence: 'none',
      cloud: profile.cloud,
      credentialError:
        session.status === 'found'
          ? 'The saved sign-in belongs to a different Knotport account. Sign in again.'
          : session.status === 'decrypt-failed' || session.status === 'unreadable'
            ? session.error
            : undefined
    })
  }
}

export async function linkProfileCloudAsync(
  profileId: string,
  userDataPath: string,
  cloud: KnotportProfileCloudSummary | undefined
): Promise<KnotportProfileListState> {
  const index = await readProfileIndexAsync(userDataPath)
  const now = Date.now()
  if (cloud) {
    forgetProfileAccountDeleted(profileId)
  }
  const profiles = index.profiles.map((profile) => {
    if (profile.id !== profileId) {
      return profile
    }
    if (!cloud) {
      const { cloud: _removed, ...rest } = profile
      return { ...rest, kind: 'local' as const, updatedAt: now, lastOpenedAt: now }
    }
    return { ...profile, kind: 'cloud-linked' as const, cloud, updatedAt: now, lastOpenedAt: now }
  })
  const nextIndex = { ...index, profiles }
  await writeProfileIndexAsync(userDataPath, nextIndex)
  return { activeProfileId: nextIndex.activeProfileId, profiles }
}

export async function findSavedTargetAsync(
  profileId: string,
  userDataPath: string,
  userId: string,
  currentCloud: KnotportProfileCloudSummary | undefined
): Promise<{
  record: PersistedSavedKnotportAccountRecord
  session: KnotportCloudSessionReadResult
} | null> {
  const records = await readSavedKnotportAccountRecords(profileId, userDataPath)
  let record = records.find((item) => item.userId === userId)
  if (!record && currentCloud?.userId === userId) {
    record = { ...currentCloud, lastActiveAt: currentCloud.linkedAt || Date.now() }
  }
  if (!record) {
    return null
  }
  const saved = await readSavedKnotportAccountSession(profileId, userDataPath, userId)
  if (saved.status === 'found') {
    return { record, session: saved }
  }
  const active = await readCurrentActiveSessionAsync(profileId, userDataPath)
  if (active.status === 'found' && active.session.identity?.userId === userId) {
    return { record, session: active }
  }
  return { record, session: saved }
}
