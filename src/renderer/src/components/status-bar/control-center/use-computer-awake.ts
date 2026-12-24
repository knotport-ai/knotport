import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { useKnotportTeamFeatureBlocked } from '@/lib/knotport-team-policy'
import { useAppStore } from '@/store/index'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import {
  computerAwakeSettingsForMode,
  normalizeComputerAwakeMode,
  type ComputerAwakeMode
} from '../../../../../shared/app-lifecycle/computer-awake-mode'

/** Off where this device's sleep is not ours to hold: web clients and teams that turned it off. */
export function useComputerAwakeAvailable(): boolean {
  const blocked = useKnotportTeamFeatureBlocked(KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.keepAwake)
  return isLocalDesktopHost() && !blocked
}

export function useComputerAwake(): {
  mode: ComputerAwakeMode
  setMode: (mode: ComputerAwakeMode) => void
} {
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const mode = normalizeComputerAwakeMode(
    settings?.computerAwakeMode,
    settings?.keepComputerAwakeWhileAgentsRun
  )
  return {
    mode,
    setMode: (next) => void updateSettings(computerAwakeSettingsForMode(next))
  }
}
