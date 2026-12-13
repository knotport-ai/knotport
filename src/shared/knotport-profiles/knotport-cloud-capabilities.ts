import type { KnotportCloudTeamPolicy } from './knotport-cloud-team-policy'

export type KnotportCloudCapabilityFlags = Record<string, boolean>

export type KnotportCloudCapabilities = {
  flags: KnotportCloudCapabilityFlags
  refreshedAt: number
  teamPolicy?: KnotportCloudTeamPolicy
  /** The web console's https origin, as auth advertises it (its ticket URLs land there). */
  consoleOrigin?: string
}

/**
 * The Relay one-link rollout, resolved per account by Knotport Cloud (permille plus an account
 * allowlist on the server); absent means off.
 */
export const KNOTPORT_CLOUD_RELAY_ONE_LINK_FLAG = 'relay.oneLink'

/** Sharing agents with teammates, resolved per account by Knotport Cloud; absent means off. */
export const KNOTPORT_CLOUD_TEAM_SHARING_FLAG = 'bots.teamSharing'
