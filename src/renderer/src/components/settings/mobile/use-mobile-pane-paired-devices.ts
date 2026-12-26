import { useCallback, useState } from 'react'
import { useMountedRef } from '@/hooks/useMountedRef'
import { usePairedMobileDevices } from '../../mobile/paired-mobile-devices'
import { useMobilePairedDeviceRevocation } from './pairing/use-mobile-paired-device-revocation'

export function useMobilePanePairedDevices() {
  const mountedRef = useMountedRef()
  const {
    devices,
    loaded: devicesLoaded,
    error: devicesLoadError,
    refresh: refreshDevices
  } = usePairedMobileDevices({ refreshOnMount: false })
  const [retryingDevices, setRetryingDevices] = useState(false)
  const revokeDevice = useMobilePairedDeviceRevocation(refreshDevices)

  const loadDevices = useCallback(async () => {
    try {
      await refreshDevices()
    } catch {
      // Store publishes `error: true` on failure; pairing stays usable while the error surfaces.
    }
  }, [refreshDevices])

  const retryLoadDevices = useCallback(() => {
    setRetryingDevices(true)
    void refreshDevices({ force: true })
      .catch(() => {
        // Store publishes `error: true` on failure.
      })
      .finally(() => {
        if (mountedRef.current) {
          setRetryingDevices(false)
        }
      })
  }, [mountedRef, refreshDevices])

  return {
    devices,
    devicesLoaded,
    devicesLoadError,
    retryingDevices,
    loadDevices,
    retryLoadDevices,
    revokeDevice
  }
}
