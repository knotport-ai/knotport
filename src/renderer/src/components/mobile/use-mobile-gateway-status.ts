import { useEffect, useRef, useState } from 'react'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import {
  reachablePairingInterfaces,
  type PairingNetworkInterface
} from '../../../../shared/remote-runtime/pairing/pairing-address-auto-selection'
import type { MobileGatewayStatus } from './MobileCloudGatewayManager'

const routeKey = (status: MobileGatewayStatus): string =>
  JSON.stringify([
    status.publicAccess,
    status.publicUrl,
    status.link?.relayGatewayId,
    status.link?.url,
    status.link?.connected
  ])

/**
 * Gateway status polled while visible, shared by the Gateways panel and the Phone popover footer. `onChanged` fires
 * when the route a phone would use changes, so a pairing code on screen can be reminted for it.
 */
export function useMobileGatewayStatus(onChanged?: () => void): {
  status: MobileGatewayStatus | undefined
  networks: PairingNetworkInterface[] | undefined
  busy: boolean
  onBusyChange: (busy: boolean) => void
  onStatus: (status: MobileGatewayStatus, routeChanged: boolean) => void
} {
  const [status, setStatus] = useState<MobileGatewayStatus>()
  const [networks, setNetworks] = useState<PairingNetworkInterface[]>()
  const [busy, setBusy] = useState(false)

  const previousRoute = useRef<string | undefined>(undefined)
  const revision = useRef(0)
  const route = status && routeKey(status)
  useEffect(() => {
    if (previousRoute.current !== undefined && route !== previousRoute.current) {
      onChanged?.()
    }
    previousRoute.current = route
  }, [route, onChanged])

  useEffect(() => {
    if (busy) {
      return
    }
    let live = true
    const refresh = (): void => {
      const request = ++revision.current
      void window.api.mobile
        .gatewayLink({ action: 'status' })
        .then((result) => {
          if (live && request === revision.current) {
            setStatus(result.ok ? result : undefined)
          }
        })
        .catch(() => {
          if (live && request === revision.current) {
            setStatus(undefined)
          }
        })
      void window.api.mobile
        .listNetworkInterfaces()
        .then(({ interfaces }) => live && setNetworks(reachablePairingInterfaces(interfaces)))
        .catch(() => undefined)
    }
    const stop = installWindowVisibilityInterval({
      run: refresh,
      intervalMs: 5_000,
      slowWhileUnfocused: true
    })
    return () => {
      live = false
      stop()
    }
  }, [busy])

  return {
    status,
    networks,
    busy,
    onBusyChange: (active) => {
      if (active) {
        revision.current += 1
      }
      setBusy(active)
    },
    onStatus: (next, routeChanged) => {
      if (routeChanged) {
        previousRoute.current = routeKey(next)
        onChanged?.()
      }
      setStatus(next)
    }
  }
}
