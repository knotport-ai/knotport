import type {
  CreateCloudLinkedKnotportProfileArgs,
  KnotportProfileListState
} from '../../../shared/knotport-profiles/knotport-profiles'
import type { ActiveKnotportProfileState } from '../profile-index-store'
import {
  createCloudLinkedKnotportProfileRecord,
  linkKnotportProfileToCloud
} from './profile-cloud-index'
import { readCloudSession, signInCloudSession } from '../cloud-session/profile-cloud-session-owner'
import { createDevKnotportCloudSession } from './profile-cloud-dev-auth'

type DevCreateProfileResult =
  | {
      status: 'created'
      list: ReturnType<typeof createCloudLinkedKnotportProfileRecord>
    }
  | { status: 'reconnect-required' }

type DevMutationResult =
  | {
      status: 'updated'
      list: KnotportProfileListState
    }
  | { status: 'reconnect-required' }

export function connectDevKnotportCloudProfile(
  active: ActiveKnotportProfileState,
  userDataPath: string
): KnotportProfileListState {
  const session = createDevKnotportCloudSession({ localProfileId: active.profile.id })
  if (active.profile.cloud && active.profile.cloud.userId !== session.cloud.userId) {
    throw new Error('Sign out of Knotport before signing in with a different account.')
  }
  signInCloudSession(active.profile.id, userDataPath, session)
  return linkKnotportProfileToCloud(active.profile.id, session.cloud, userDataPath)
}

export function createDevCloudLinkedKnotportProfile(
  active: ActiveKnotportProfileState,
  userDataPath: string,
  args: CreateCloudLinkedKnotportProfileArgs
): DevCreateProfileResult {
  if (readCloudSession(active.profile.id, userDataPath).status !== 'found') {
    return { status: 'reconnect-required' }
  }
  const session = createDevKnotportCloudSession({ orgId: args.orgId })
  const list = createCloudLinkedKnotportProfileRecord(
    session.cloud,
    { name: args.name },
    userDataPath
  )
  signInCloudSession(list.profile.id, userDataPath, session)
  return { status: 'created', list }
}

export function refreshDevKnotportCloudProfile(
  active: ActiveKnotportProfileState,
  userDataPath: string
): DevMutationResult {
  if (
    !active.profile.cloud ||
    readCloudSession(active.profile.id, userDataPath).status !== 'found'
  ) {
    return { status: 'reconnect-required' }
  }
  const session = createDevKnotportCloudSession({
    localProfileId: active.profile.id,
    cloudProfileId: active.profile.cloud.cloudProfileId,
    orgId: active.profile.cloud.activeOrgId
  })
  signInCloudSession(active.profile.id, userDataPath, session)
  return {
    status: 'updated',
    list: linkKnotportProfileToCloud(active.profile.id, session.cloud, userDataPath)
  }
}

export function selectDevKnotportCloudOrg(
  active: ActiveKnotportProfileState,
  userDataPath: string,
  orgId: string
): DevMutationResult {
  if (
    !active.profile.cloud ||
    readCloudSession(active.profile.id, userDataPath).status !== 'found'
  ) {
    return { status: 'reconnect-required' }
  }
  const session = createDevKnotportCloudSession({
    localProfileId: active.profile.id,
    cloudProfileId: active.profile.cloud.cloudProfileId,
    orgId
  })
  signInCloudSession(active.profile.id, userDataPath, session)
  return {
    status: 'updated',
    list: linkKnotportProfileToCloud(active.profile.id, session.cloud, userDataPath)
  }
}
