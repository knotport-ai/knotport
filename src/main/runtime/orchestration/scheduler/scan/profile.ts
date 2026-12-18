import {
  resolveHarnessProfile,
  type HarnessProfile
} from '../../../../../shared/harness/harness-profile'
import {
  BUNDLED_HARNESS_PROFILE_SNAPSHOT,
  type HarnessProfileCatalogSnapshot
} from '../../../../../shared/harness/harness-profile-catalog'

// Kept apart from the scan contract: schedule storage loads the contract, and profile resolution must
// stay out of everything security and shared-group code reaches (harness-profile-security-boundary).

/** The harness profile a scan model runs under. Unknown models fall back to `guided`. */
export function scanProfile(
  agent: string,
  model: string,
  catalog: HarnessProfileCatalogSnapshot = BUNDLED_HARNESS_PROFILE_SNAPSHOT
): HarnessProfile {
  return resolveHarnessProfile({ agent, model, catalog }).profile
}
