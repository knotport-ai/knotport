import type {
  PeopleAccountProfile,
  PeopleAccountProfilePatch
} from '../../shared/conversations/people'
import { PeopleRequestError, type PeopleSyncClient, type SyncAuth } from './people-sync-client'

function isAvatarVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isAvatarVersionConflict(error: unknown): boolean {
  return (
    error instanceof PeopleRequestError &&
    ((error.statusCode === 409 && error.errorCode === 'avatar_conflict') ||
      (error.statusCode === 400 && error.errorCode === 'invalid_avatar_version'))
  )
}

export async function patchWithResolvedAvatarVersion(
  client: PeopleSyncClient,
  auth: SyncAuth,
  patch: PeopleAccountProfilePatch
): Promise<PeopleAccountProfile> {
  if (!patch.avatarMutation) {
    return client.updateAccountProfile(auth, patch)
  }
  let resolvedPatch = patch
  if (
    !isAvatarVersion(patch.avatarMutation.expectedVersion) &&
    typeof client.accountProfile === 'function'
  ) {
    const current = await client.accountProfile(auth)
    resolvedPatch = {
      ...patch,
      avatarMutation: {
        ...patch.avatarMutation,
        expectedVersion: isAvatarVersion(current.avatar.version) ? current.avatar.version : 0
      }
    }
  }
  try {
    return await client.updateAccountProfile(auth, resolvedPatch)
  } catch (error) {
    if (!isAvatarVersionConflict(error) || typeof client.accountProfile !== 'function') {
      throw error
    }
    const latest = await client.accountProfile(auth)
    return client.updateAccountProfile(auth, {
      ...patch,
      avatarMutation: {
        ...patch.avatarMutation,
        expectedVersion: isAvatarVersion(latest.avatar.version) ? latest.avatar.version : 0
      }
    })
  }
}
