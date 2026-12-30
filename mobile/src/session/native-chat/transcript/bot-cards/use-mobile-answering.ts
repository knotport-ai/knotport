// An answer from a card: one at a time, only while its computer can be reached, and what the host said
// when it refused.
import { useCallback, useRef, useState, useSyncExternalStore } from 'react'
import { errorMessage } from '../../../../../../src/shared/errors/error-message'
import { useClientState } from '../../../../query/host-mutation'
import { hostConnectionEpoch } from '../../../../query/host-status-query'
import { useCalmConnectionState } from '../../../../transport/connection/calm-connection-state'
import { botFailureMessage } from '../../../../bots/bot-failure-message'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'

export type MobileHostReach = {
  /** An answer sent now would arrive. */
  reachable: boolean
  /** It has been out of reach for long enough to say so: a drop that heals at once is not named. */
  offline: boolean
}

export function useMobileHostReach(client: RpcClient | null): MobileHostReach {
  const state = useClientState(client)
  const calm = useCalmConnectionState(state, client?.getLastConnectedAt() ?? null)
  return { reachable: state === 'connected', offline: calm !== 'connected' }
}

/** Which connection to their computer this is. What was read on an earlier one may have changed while it
 *  was down, so nothing is answered on it. */
export function useMobileHostConnection(client: RpcClient | null): string | null {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const stops = [client?.onStateChange(onChange), client?.onConnectionPathChange?.(onChange)]
      return () => stops.forEach((stop) => stop?.())
    },
    [client]
  )
  return useSyncExternalStore(subscribe, () => client && hostConnectionEpoch(client))
}

export function useMobileAnswering(blocked: boolean): {
  busy: boolean
  error: string | null
  run: (work: () => Promise<void>) => void
} {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Set at once, where `busy` waits for a render: a second tap in between sends nothing.
  const inFlight = useRef(false)
  return {
    busy,
    error,
    run: (work) => {
      if (blocked || inFlight.current) {
        return
      }
      inFlight.current = true
      setBusy(true)
      setError(null)
      void work()
        .catch((caught: unknown) => setError(botFailureMessage(caught) ?? errorMessage(caught)))
        .finally(() => {
          inFlight.current = false
          setBusy(false)
        })
    }
  }
}
