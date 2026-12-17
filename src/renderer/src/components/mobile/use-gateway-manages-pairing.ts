import { useEffect, useState } from 'react'
import { useMobileRelayStatus } from './use-mobile-relay-status'

/**
 * True when the built-in gateway decides how phones reach this computer, and Relay has nothing to
 * offer: the choice between Relay and the local network then only misleads, as one code covers both.
 */
export function useGatewayManagesPairing(): boolean {
  const [available, setAvailable] = useState(false)
  const { status } = useMobileRelayStatus()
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
  return available && status === 'offline'
}
