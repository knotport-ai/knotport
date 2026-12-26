import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import type { PhoneRoutePolicy } from '../../../../../shared/remote-runtime/pairing/phone-route-policy'
import { useMobilePairingDevicePolling } from '../pairing/mobile-pairing-device-polling'
import {
  getPairedMobileDevicesSnapshot,
  refreshPairedMobileDevices,
  rememberTaskAccessDecision,
  replacePairedMobileDevices,
  usePairedMobileDevices,
  type PairedMobileDevice
} from '../paired-mobile-devices'

/** A phone seen within this window reads as active; `lastSeenAt` is stamped on each authenticated session. */
export const PHONE_ACTIVE_WINDOW_MS = 5 * 60_000

export function isPhoneActive(device: PairedMobileDevice, now: number): boolean {
  return device.lastSeenAt > 0 && now - device.lastSeenAt <= PHONE_ACTIVE_WINDOW_MS
}

/**
 * Paired phones for the popover: loads once on open, watches for a phone completing a pairing while the popover is
 * open (poll plus main's devices-changed push), and owns revoke and Task access.
 */
export function usePhonePairedDevices({ onDevicePaired }: { onDevicePaired: () => void }): {
  devices: readonly PairedMobileDevice[]
  loaded: boolean
  loadError: boolean
  retrying: boolean
  retryLoad: () => void
  revokingDeviceIds: readonly string[]
  revokeDevice: (deviceId: string) => void
  setTaskAccess: (deviceId: string, enabled: boolean) => void
  setRoutePolicy: (deviceId: string, routePolicy: PhoneRoutePolicy) => void
} {
  const { devices, error: snapshotError, refresh } = usePairedMobileDevices({ refreshOnMount: false })
  const mountedRef = useMountedRef()
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [retrying, setRetrying] = useState(false)
  // The count the open popover started from; a larger count means a phone just paired with the code on screen.
  const [baseline, setBaseline] = useState<number | null>(null)
  const [revokingDeviceIds, setRevokingDeviceIds] = useState<string[]>([])
  const revokingDeviceIdsRef = useRef(new Set<string>())
  const announceDevicePaired = useEffectEvent(onDevicePaired)

  const loadDevices = useCallback(
    async (opts: { force?: boolean } = {}): Promise<readonly PairedMobileDevice[]> => {
      try {
        const next = await refresh(opts)
        if (mountedRef.current) {
          setLoadError(false)
        }
        return next
      } catch (err) {
        console.error('mobile.listDevices failed', err)
        if (mountedRef.current) {
          setLoadError(true)
        }
        return getPairedMobileDevicesSnapshot()
      }
    },
    [mountedRef, refresh]
  )

  const retryLoad = useCallback(() => {
    setRetrying(true)
    void loadDevices({ force: true }).finally(() => {
      if (mountedRef.current) {
        setRetrying(false)
        setLoaded(true)
      }
    })
  }, [loadDevices, mountedRef])

  useEffect(() => {
    let cancelled = false
    void loadDevices().then((initial) => {
      if (!cancelled) {
        setBaseline(initial.length)
        setLoaded(true)
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadDevices])

  useEffect(() => {
    if (baseline === null || devices.length === baseline) {
      return
    }
    // Follow revocations down too, or pairing after a revoke would never read as new.
    setBaseline(devices.length)
    if (devices.length > baseline) {
      announceDevicePaired()
    }
  }, [baseline, devices.length])

  const polledLoadDevices = useCallback(async () => {
    await loadDevices()
  }, [loadDevices])
  useMobilePairingDevicePolling({
    deviceCountAtQr: baseline,
    currentDeviceCount: devices.length,
    loadDevices: polledLoadDevices
  })

  const revokeDevice = useCallback(
    (deviceId: string): void => {
      // Ref, not a state updater: React may defer the updater past this check.
      if (revokingDeviceIdsRef.current.has(deviceId)) {
        return
      }
      revokingDeviceIdsRef.current.add(deviceId)
      setRevokingDeviceIds((prev) => [...prev, deviceId])
      void (async () => {
        try {
          const { revoked } = await window.api.mobile.revokeDevice({ deviceId })
          // revoked=false is failure; do not refresh or announce success.
          if (!revoked) {
            throw new Error('mobile.revokeDevice returned revoked=false')
          }
          try {
            await refresh({ force: true })
          } catch (err) {
            // Once revoked, a failed reload still drops the phone from the last-known list.
            console.error('mobile.listDevices failed after revoke', err)
            replacePairedMobileDevices(
              getPairedMobileDevicesSnapshot().filter((d) => d.deviceId !== deviceId)
            )
          }
          if (mountedRef.current) {
            toast.success(
              translate('auto.components.mobile.MobilePage.255372e6e8', 'Device revoked')
            )
          }
        } catch {
          if (mountedRef.current) {
            toast.error(
              translate('auto.components.mobile.MobilePage.4e1eb5d55c', 'Failed to revoke device')
            )
          }
        } finally {
          revokingDeviceIdsRef.current.delete(deviceId)
          if (mountedRef.current) {
            setRevokingDeviceIds((prev) => prev.filter((id) => id !== deviceId))
          }
        }
      })()
    },
    [mountedRef, refresh]
  )

  const setTaskAccess = useCallback((deviceId: string, enabled: boolean): void => {
    // The owner has now chosen for this phone, so pairing stops choosing for them.
    rememberTaskAccessDecision(deviceId)
    void window.api.mobile
      .setTaskAccess({ deviceId, enabled })
      .then(({ saved }) => {
        if (!saved) {
          toast.error(
            translate(
              'components.mobile.taskAccess.failed',
              'Could not change task access. Open Knotport Mobile on that phone once, then try again.'
            )
          )
        }
        return refreshPairedMobileDevices({ force: true })
      })
      .catch(() => undefined)
  }, [])

  const setRoutePolicy = useCallback((deviceId: string, routePolicy: PhoneRoutePolicy): void => {
    void window.api.mobile
      .setRoutePolicy?.({ deviceId, routePolicy })
      .then(({ saved }) => {
        if (!saved) {
          toast.error(
            translate(
              'components.mobile.route.updateFailed',
              'Could not update the connection route. Try again.'
            )
          )
        }
        return refreshPairedMobileDevices({ force: true })
      })
      .catch(() => undefined)
  }, [])

  return {
    devices,
    loaded,
    loadError: loadError || snapshotError,
    retrying,
    retryLoad,
    revokingDeviceIds,
    revokeDevice,
    setTaskAccess,
    setRoutePolicy
  }
}
