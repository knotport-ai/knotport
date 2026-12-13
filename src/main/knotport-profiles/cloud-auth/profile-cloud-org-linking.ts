import type {
  CreateCloudLinkedKnotportProfileArgs,
  CreateCloudLinkedKnotportProfileResult,
  KnotportProfileAuthStatus,
  SelectKnotportProfileOrgResult
} from '../../../shared/knotport-profiles/knotport-profiles'
import { ensureActiveKnotportProfile } from '../profile-index-store'
import {
  getKnotportCloudAuthConfig,
  isKnotportCloudDevAuthEnabled
} from './profile-cloud-auth-config'
import { signInCloudSession } from '../cloud-session/profile-cloud-session-owner'
import { createKnotportCloudProfile } from './profile-cloud-client'
import { createCloudLinkedKnotportProfileRecord } from './profile-cloud-index'
import { runWithFreshKnotportCloudSession } from '../cloud-session/profile-cloud-session-refresh'
import {
  createDevCloudLinkedKnotportProfile,
  selectDevKnotportCloudOrg
} from './profile-cloud-dev-service'
import { getKnotportProfileAuthStatusFromProfile } from './profile-cloud-auth-status'
import { selectCloudOrg } from '../cloud-org/profile-cloud-org-selection'

export function getCurrentKnotportProfileAuthStatus(
  userDataPath: string
): KnotportProfileAuthStatus {
  return getKnotportProfileAuthStatusFromProfile(
    ensureActiveKnotportProfile(userDataPath),
    userDataPath
  )
}

export async function createCloudLinkedKnotportProfile(
  userDataPath: string,
  args: CreateCloudLinkedKnotportProfileArgs
): Promise<CreateCloudLinkedKnotportProfileResult> {
  const active = ensureActiveKnotportProfile(userDataPath)
  if (isKnotportCloudDevAuthEnabled()) {
    const result = createDevCloudLinkedKnotportProfile(active, userDataPath, args)
    if (result.status !== 'created') {
      return {
        status: 'reconnect-required',
        auth: getKnotportProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    return {
      status: 'created',
      auth: getCurrentKnotportProfileAuthStatus(userDataPath),
      activeProfileId: result.list.activeProfileId,
      profiles: result.list.profiles,
      profile: result.list.profile
    }
  }

  const configState = getKnotportCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getKnotportProfileAuthStatusFromProfile(active, userDataPath)
    }
  }
  try {
    const operation = await runWithFreshKnotportCloudSession(
      configState.config,
      active,
      userDataPath,
      (session) => createKnotportCloudProfile(configState.config, session, args)
    )
    if (operation.status !== 'ok') {
      return {
        status: 'reconnect-required',
        auth: getKnotportProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    const created = operation.value
    const list = createCloudLinkedKnotportProfileRecord(
      created.cloud,
      { name: args.name },
      userDataPath
    )
    signInCloudSession(list.profile.id, userDataPath, created)
    return {
      status: 'created',
      auth: getCurrentKnotportProfileAuthStatus(userDataPath),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles,
      profile: list.profile
    }
  } catch (error) {
    return {
      status: 'failed',
      auth: getCurrentKnotportProfileAuthStatus(userDataPath),
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

export async function selectCurrentKnotportProfileOrg(
  userDataPath: string,
  orgId: string
): Promise<SelectKnotportProfileOrgResult> {
  const active = ensureActiveKnotportProfile(userDataPath)
  if (isKnotportCloudDevAuthEnabled()) {
    const result = selectDevKnotportCloudOrg(active, userDataPath, orgId)
    if (result.status !== 'updated') {
      return {
        status: 'reconnect-required',
        auth: getKnotportProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    return {
      status: 'selected',
      auth: getCurrentKnotportProfileAuthStatus(userDataPath),
      activeProfileId: result.list.activeProfileId,
      profiles: result.list.profiles
    }
  }

  const configState = getKnotportCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getKnotportProfileAuthStatusFromProfile(active, userDataPath)
    }
  }
  try {
    const list = await selectCloudOrg({
      config: configState.config,
      active,
      userDataPath,
      orgId
    })
    if (!list) {
      return {
        status: 'reconnect-required',
        auth: getKnotportProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    return {
      status: 'selected',
      auth: getCurrentKnotportProfileAuthStatus(userDataPath),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles
    }
  } catch (error) {
    return {
      status: 'failed',
      auth: getCurrentKnotportProfileAuthStatus(userDataPath),
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
