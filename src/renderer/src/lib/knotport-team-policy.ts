import { useAppStore } from '@/store'
import {
  isKnotportCloudTeamFeatureBlocked,
  type KnotportCloudTeamFeatureFlag
} from '../../../shared/knotport-profiles/knotport-cloud-team-policy'

export function useKnotportTeamFeatureBlocked(flag: KnotportCloudTeamFeatureFlag): boolean {
  return useAppStore((state) =>
    isKnotportCloudTeamFeatureBlocked(state.knotportProfileAuthStatus, flag)
  )
}
