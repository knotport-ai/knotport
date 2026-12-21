import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { gatewayServiceHost } from '../../../../shared/gateway/gateway-service-address'
import { useMobileRelayStatus } from './use-mobile-relay-status'

/**
 * True when only the self-hosted gateway link decides how phones reach this computer and no
 * managed or custom gateway service is configured: hiding the Relay/LAN selector avoids offering
 * an unconfigured Relay option. Once a gateway service is saved, keep the selector available so
 * the person can deliberately pair a phone for the same network only (`local-only`).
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
  return !serviceSaved && available && status === 'offline'
}
