import type { RefreshCurrentKnotportProfileAuthResult } from '../../../shared/knotport-profiles/knotport-profiles'
import {
  getKnotportCloudAuthConfig,
  isKnotportCloudDevAuthEnabled
} from './profile-cloud-auth-config'
import { getKnotportProfileAuthStatusFromProfile } from './profile-cloud-auth-status'
import {
  refreshKnotportCloudCapabilities,
  uploadDesktopReportAfterCapabilityRefresh
} from './profile-cloud-client'
import { ensureActiveKnotportProfile } from '../profile-index-store'
import { refreshDevKnotportCloudProfile } from './profile-cloud-dev-service'
import {
  commitCloudSessionCapabilities,
  takeCloudSessionTicket,
  type CloudSessionTicket
} from '../cloud-session/profile-cloud-session-owner'
import { runWithFreshKnotportCloudSession } from '../cloud-session/profile-cloud-session-refresh'

export async function refreshCurrentKnotportProfileAuth(
  userDataPath: string
): Promise<RefreshCurrentKnotportProfileAuthResult> {
  const active = ensureActiveKnotportProfile(userDataPath)
  const auth = () => getKnotportProfileAuthStatusFromProfile(active, userDataPath)
  if (!active.profile.cloud) {
    return { status: 'local', auth: auth() }
  }
  if (isKnotportCloudDevAuthEnabled()) {
    const result = refreshDevKnotportCloudProfile(active, userDataPath)
    if (result.status !== 'updated') {
      return { status: 'reconnect-required', auth: auth() }
    }
    return {
      status: 'refreshed',
      auth: auth(),
      activeProfileId: result.list.activeProfileId,
      profiles: result.list.profiles
    }
  }
  const configState = getKnotportCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured', auth: auth() }
  }
  try {
    const cloud = active.profile.cloud
    let ticket: CloudSessionTicket | undefined
    const operation = await runWithFreshKnotportCloudSession(
      configState.config,
      active,
      userDataPath,
      async (session) => {
        // Take the ticket after refresh because refreshing may relink the session.
        ticket = takeCloudSessionTicket(active.profile.id, userDataPath)
        return {
          session,
          refresh: await refreshKnotportCloudCapabilities(configState.config, session)
        }
      },
      { partOf: 'policy-refresh' }
    )
    if (operation.status !== 'ok' || !ticket) {
      return { status: 'reconnect-required', auth: auth() }
    }
    const { refresh, session } = operation.value
    if (
      refresh.cloud &&
      (refresh.cloud.userId !== cloud.userId ||
        refresh.cloud.cloudProfileId !== cloud.cloudProfileId)
    ) {
      throw new Error('knotport_cloud_identity_changed_during_capability_refresh')
    }
    const list = commitCloudSessionCapabilities(active.profile.id, userDataPath, ticket, refresh)
    if (!list) {
      return { status: 'reconnect-required', auth: auth() }
    }
    if (list.activeProfileId === active.profile.id) {
      // Reporting is separate so inventory outages do not affect sign-in or policy refresh.
      void uploadDesktopReportAfterCapabilityRefresh(
        configState.config,
        session,
        refresh.capabilities
      ).catch(() => undefined)
    }
    return {
      status: 'refreshed',
      auth: getKnotportProfileAuthStatusFromProfile(
        ensureActiveKnotportProfile(userDataPath),
        userDataPath
      ),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles
    }
  } catch (error) {
    return {
      status: 'failed',
      auth: auth(),
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
