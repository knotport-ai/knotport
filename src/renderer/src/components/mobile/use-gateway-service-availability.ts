import { useEffect, useSyncExternalStore } from 'react'
import type { GatewayServiceAvailability } from '../../../../shared/gateway/gateway-service-account'

let known: GatewayServiceAvailability | null = null
const listeners = new Set<() => void>()

function publish(next: GatewayServiceAvailability | null): void {
  known = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function read(): void {
  const ask = window.api.mobile.gatewayServiceAvailability
  if (!ask) {
    publish('unknown')
    return
  }
  // Main keeps the answer for a while, so asking on every mount costs no request.
  void ask()
    .catch((): GatewayServiceAvailability => 'unknown')
    .then(publish)
}

/** Whether Knotport Gateway is open for use yet; null until the first answer. */
export function useGatewayServiceAvailability(enabled = true): GatewayServiceAvailability | null {
  useEffect(() => {
    if (enabled) {
      read()
    }
  }, [enabled])
  return useSyncExternalStore(subscribe, () => known)
}

export function resetGatewayAvailabilityForTests(): void {
  publish(null)
}
