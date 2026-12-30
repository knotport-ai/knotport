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
    } catch (error) {
      // The store publishes `error: true`, which the list shows; pairing stays usable meanwhile.
      console.error('mobile.listDevices failed', error)
    }
  }, [refreshDevices])

  const retryLoadDevices = useCallback(() => {
    setRetryingDevices(true)
    void refreshDevices({ force: true })
      .catch((error: unknown) => {
        // The store publishes `error: true`, which the list shows.
        console.error('mobile.listDevices failed', error)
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
