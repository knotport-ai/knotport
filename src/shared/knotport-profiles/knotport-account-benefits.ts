// What the account pane may list as included with the account: only what the service the profile is
// signed in to says the account has, from the session's capabilities. A service that sends none, such
// as the Knotport sync service, gets none listed.
import type { KnotportCloudCapabilities } from './knotport-cloud-capabilities'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from './knotport-cloud-team-policy'

/** The share service's own creation grant: artifacts and skill links are both made there. */
const SHARE_CREATE = 'share.create'

export type KnotportAccountBenefits = { artifacts: boolean; relay: boolean; skills: boolean }

export function knotportAccountBenefits(
  capabilities: KnotportCloudCapabilities | undefined
): KnotportAccountBenefits {
  const flags = capabilities?.flags ?? {}
  const canShare = flags[SHARE_CREATE] === true
  return {
    // A team may still turn artifact sharing off for its members.
    artifacts: canShare && flags[KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.artifactSharing] !== false,
    // The relay's own entitlement, which it checks before it connects.
    relay: flags[KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.mobileRelay] === true,
    skills: canShare
  }
}
