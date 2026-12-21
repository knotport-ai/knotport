import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { gatewayServiceHost } from '../../../../shared/gateway/gateway-service-address'
import { useMobileRelayStatus } from './use-mobile-relay-status'

/**
 * True when the built-in gateway decides how phones reach this computer, and Relay has nothing to
 * offer: the choice between Relay and the local network then only misleads, as one code covers both.
 * The same holds once a gateway service is saved: it is one more gateway, managed with the others.
 */
export function useGatewayManagesPairing(): boolean {
  const [available, setAvailable] = useState(false)
  const { status } = useMobileRelayStatus()
  const serviceSaved = useAppStore(
    (s) => gatewayServiceHost(s.settings?.mobileGatewayServiceUrl) !== null
  )
  useEffect(() => {
    let live = true
    void window.api.mobile
      .gatewayLink({ action: 'status' })
      .then((result) => live && setAvailable(result.ok))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  return serviceSaved || (available && status === 'offline')
}
