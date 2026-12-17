import type {
  KnotportProfileAuthStatus,
  KnotportProfileSummary
} from '../../../shared/knotport-profiles/knotport-profiles'
import { evaluateManagedAuthGate } from '../../../shared/knotport-profiles/knotport-managed-auth-gate'
import { cleanCloudServiceUrl } from '../../../shared/network/cloud-service-url'
import {
  readActiveKnotportProfileSummaryAsync,
  type ActiveKnotportProfileState
} from '../profile-index-store'
import { getManagedPolicyState } from '../managed-policy/managed-policy-state'
import {
  getKnotportCloudAuthConfig,
  isKnotportCloudDevAuthEnabled,
  isPackagedKnotportBuild
} from './profile-cloud-auth-config'
import {
  readCloudSession,
  readCloudSessionAsync
} from '../cloud-session/profile-cloud-session-owner'
import type { KnotportCloudSessionReadResult } from '../cloud-session/profile-cloud-session-store'
import { sessionBelongsToProfile } from '../cloud-session/profile-cloud-session-identity'
import { wasProfileAccountDeleted } from '../cloud-session/profile-cloud-account-deleted'

function resolveConfiguredCloudApiBaseUrl(
  configState: ReturnType<typeof getKnotportCloudAuthConfig>
): string | undefined {
  if (configState.configured) {
    return configState.config.apiBaseUrl
  }
  if (isPackagedKnotportBuild()) {
    return undefined
  }
  return cleanCloudServiceUrl(process.env.KNOTPORT_CLOUD_API_URL, true) ?? undefined
}

function finalizeAuthStatus(
  status: KnotportProfileAuthStatus,
  cloudApiBaseUrl: string | undefined
): KnotportProfileAuthStatus {
  const withCloudBaseUrl = cloudApiBaseUrl ? { ...status, cloudApiBaseUrl } : status
  const managedGate = evaluateManagedAuthGate(getManagedPolicyState(), withCloudBaseUrl)
  return managedGate ? { ...withCloudBaseUrl, managedGate } : withCloudBaseUrl
}

export function getKnotportProfileAuthStatusFromProfile(
  active: ActiveKnotportProfileState,
  userDataPath: string
): KnotportProfileAuthStatus {
  return statusFromSession(
    active.profile,
    active.profile.cloud ? readCloudSession(active.profile.id, userDataPath) : null
  )
}

export async function getKnotportProfileAuthStatusFromProfileAsync(
  active: ActiveKnotportProfileState,
  userDataPath: string
): Promise<KnotportProfileAuthStatus> {
  return statusFromSession(
    active.profile,
    active.profile.cloud ? await readCloudSessionAsync(active.profile.id, userDataPath) : null
  )
}

export async function getKnotportProfileAuthStatusAsync(
  userDataPath: string
): Promise<KnotportProfileAuthStatus> {
  let profile = await readActiveKnotportProfileSummaryAsync(userDataPath)
  while (profile.cloud) {
    const session = await readCloudSessionAsync(profile.id, userDataPath)
    const current = await readActiveKnotportProfileSummaryAsync(userDataPath)
    if (
      current.id === profile.id &&
      current.cloud?.userId === profile.cloud.userId &&
      current.cloud.cloudProfileId === profile.cloud.cloudProfileId &&
      current.cloud.activeOrgId === profile.cloud.activeOrgId
    ) {
      return statusFromSession(current, session)
    }
    profile = current
  }
  return statusFromSession(profile, null)
}

function statusFromSession(
  profile: KnotportProfileSummary,
  session: KnotportCloudSessionReadResult | null
): KnotportProfileAuthStatus {
  const configState = getKnotportCloudAuthConfig()
  const cloudApiBaseUrl = resolveConfiguredCloudApiBaseUrl(configState)
  const devAuthEnabled = isKnotportCloudDevAuthEnabled()
  const configured = configState.configured || devAuthEnabled
  const cloud = profile.cloud
  if (!cloud || !session) {
    return finalizeAuthStatus(
      {
        activeProfileId: profile.id,
        configured,
        state: configured ? 'local' : 'unconfigured',
        persistence: 'none',
        setupMessage: configured ? undefined : configState.setupMessage,
        ...(wasProfileAccountDeleted(profile.id)
          ? { signedOutReason: 'account-deleted' as const }
          : {})
      },
      cloudApiBaseUrl
    )
  }

  if (!configured) {
    return finalizeAuthStatus(
      {
        activeProfileId: profile.id,
        configured: false,
        state: 'unconfigured',
        persistence: session.status === 'found' ? session.persistence : 'none',
        cloud,
        credentialError:
          session.status === 'decrypt-failed' || session.status === 'unreadable'
            ? session.error
            : undefined,
        setupMessage: configState.setupMessage
      },
      cloudApiBaseUrl
    )
  }
  if (session.status === 'found' && !sessionBelongsToProfile(session.session, cloud)) {
    return finalizeAuthStatus(
      {
        activeProfileId: profile.id,
        configured,
        state: 'reconnect-required',
        persistence: 'none',
        cloud,
        credentialError: 'The saved sign-in belongs to a different Knotport account. Sign in again.'
      },
      cloudApiBaseUrl
    )
  }
  if (session.status === 'found') {
    return finalizeAuthStatus(
      {
        activeProfileId: profile.id,
        configured,
        state: 'connected',
        persistence: session.persistence,
        cloud,
        organizations: session.session.organizations,
        capabilities: session.session.capabilities
      },
      cloudApiBaseUrl
    )
  }

  return finalizeAuthStatus(
    {
      activeProfileId: profile.id,
      configured,
      state: 'reconnect-required',
      persistence: 'none',
      cloud,
      credentialError:
        session.status === 'decrypt-failed' || session.status === 'unreadable'
          ? session.error
          : undefined
    },
    cloudApiBaseUrl
  )
}
