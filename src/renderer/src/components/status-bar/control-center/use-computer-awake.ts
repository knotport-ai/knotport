import { useEffect, useState } from 'react'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { useKnotportTeamFeatureBlocked } from '@/lib/knotport-team-policy'
import { useAppStore } from '@/store/index'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import {
  computerAwakeSettingsForMode,
  normalizeComputerAwakeMode,
  type ComputerAwakeMode,
  type ComputerAwakeStatus
} from '../../../../../shared/app-lifecycle/computer-awake-mode'

/** Off where this device's sleep is not ours to hold: web clients and teams that turned it off. */
export function useComputerAwakeAvailable(): boolean {
  const blocked = useKnotportTeamFeatureBlocked(KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.keepAwake)
  return isLocalDesktopHost() && !blocked
}

export function useComputerAwake(): {
  mode: ComputerAwakeMode
  /** Whether the computer is being kept awake right now. */
  active: boolean
  setMode: (mode: ComputerAwakeMode) => void
} {
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const mode = normalizeComputerAwakeMode(
    settings?.computerAwakeMode,
    settings?.keepComputerAwakeWhileAgentsRun
  )
  const [service, setService] = useState<ComputerAwakeStatus>({ mode: 'off', active: false })
  useEffect(() => {
    let mounted = true
    const update = (status: ComputerAwakeStatus): void => {
      if (mounted) {
        setService(status)
      }
    }
    const unsubscribe = window.api.agentAwake.onChanged(update)
    void window.api.agentAwake
      .getStatus()
      .then(update)
      .catch(() => {})
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])
  return {
    mode,
    // Until the service catches up with a new choice, On is known to hold and the others are not.
    active: service.mode === mode ? service.active : mode === 'on',
    setMode: (next) => void updateSettings(computerAwakeSettingsForMode(next))
  }
}
