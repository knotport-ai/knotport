import type { KnotportCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import {
  KnotportCloudRequestError,
  selectKnotportCloudOrg
} from '../cloud-auth/profile-cloud-client'
import { forceRefreshKnotportCloudSession } from '../cloud-session/profile-cloud-session-refresh'
import type { ActiveKnotportProfileState } from '../profile-index-store'
import type { KnotportProfileListState } from '../../../shared/knotport-profiles/knotport-profiles'
import {
  beginCloudSessionRelink,
  commitCloudSessionRelink,
  readCloudSession
} from '../cloud-session/profile-cloud-session-owner'
import { getActiveManagedPolicy } from '../managed-policy/managed-policy-state'

export async function selectCloudOrg(input: {
  config: KnotportCloudAuthConfig
  active: ActiveKnotportProfileState
  userDataPath: string
  orgId: string
}): Promise<KnotportProfileListState | null> {
  const managedAllowedOrgs = getActiveManagedPolicy()?.allowedOrgIds
  if (managedAllowedOrgs?.length && !managedAllowedOrgs.includes(input.orgId)) {
    throw new Error('Organization switching is restricted by your organization policy.')
  }
  const profileId = input.active.profile.id
  const cloud = input.active.profile.cloud
  const stored = readCloudSession(profileId, input.userDataPath)
  if (!cloud || stored.status !== 'found') {
    return null
  }
  const ticket = beginCloudSessionRelink(profileId, input.userDataPath)
  let selected
  try {
    selected = await selectKnotportCloudOrg(input.config, stored.session, input.orgId)
  } catch (error) {
    if (!(error instanceof KnotportCloudRequestError) || error.statusCode !== 401) {
      throw error
    }
    const refreshed = await forceRefreshKnotportCloudSession(
      input.config,
      input.active,
      input.userDataPath,
      stored.session
    )
    if (refreshed.status !== 'found') {
      throw error
    }
    selected = await selectKnotportCloudOrg(input.config, refreshed.session, input.orgId)
  }
  if (
    selected.cloud.userId !== cloud.userId ||
    selected.cloud.cloudProfileId !== cloud.cloudProfileId ||
    selected.cloud.activeOrgId !== input.orgId
  ) {
    throw new Error('knotport_cloud_org_selection_identity_mismatch')
  }
  const list = commitCloudSessionRelink(profileId, input.userDataPath, ticket, selected)
  if (!list) {
    throw new Error('stale_cloud_session_mutation')
  }
  return list
}
