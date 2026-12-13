import type { KnotportProfileSummary } from '../../../shared/knotport-profiles/knotport-profiles'
import { logStartupMilestone } from '../../startup/diagnostics/startup-diagnostics'
import { readCloudSessionAsync } from '../cloud-session/profile-cloud-session-owner'
import { initializeManagedPolicy } from '../managed-policy/managed-policy-state'
import { initializeActiveTeamProfile } from './active-team-capabilities'

export async function initializeTeamCapabilities(
  userDataPath: string,
  profile: KnotportProfileSummary
): Promise<void> {
  logStartupMilestone('active-profile-index-ready')
  await initializeManagedPolicy()
  const finish = initializeActiveTeamProfile(userDataPath, profile)
  if (profile.cloud) {
    const result = await readCloudSessionAsync(profile.id, userDataPath)
    finish(result.status === 'found' ? result.session : undefined)
  }
  logStartupMilestone('active-profile-policy-ready')
}
