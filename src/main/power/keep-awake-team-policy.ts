import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../shared/knotport-profiles/knotport-cloud-team-policy'
import { isTeamFeatureBlocked } from '../knotport-profiles/cloud-auth/active-team-capabilities'

export function isKeepAwakeBlockedByTeam(): boolean {
  return isTeamFeatureBlocked(KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.keepAwake)
}
