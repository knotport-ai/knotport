// The sync service's verdict that the account behind a sign-in was deleted, on this device or another,
// and which profiles were signed out for it, so the account pane can say why.
import { KnotportCloudRequestError } from '../cloud-auth/profile-cloud-request-error'

const ACCOUNT_DELETED = 'account_deleted'

/** A refresh answers `400 invalid_grant` with this reason; a bearer call answers `401` with it. */
export function isCloudAccountDeleted(error: unknown): boolean {
  return (
    error instanceof KnotportCloudRequestError &&
    (error.errorCode === ACCOUNT_DELETED || error.reason === ACCOUNT_DELETED)
  )
}

// For this run of the app only: a restart shows the ordinary signed-out line.
const deletedProfiles = new Set<string>()

export function markProfileAccountDeleted(profileId: string): void {
  deletedProfiles.add(profileId)
}

export function wasProfileAccountDeleted(profileId: string): boolean {
  return deletedProfiles.has(profileId)
}

/** A new sign-in on the profile ends the reason. */
export function forgetProfileAccountDeleted(profileId: string): void {
  deletedProfiles.delete(profileId)
}
