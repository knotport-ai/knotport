import { useCallback, useRef, useState } from 'react'
import { useGatewayService } from './use-gateway-service'
import type { MobileRelayMintFailure } from '../../../../shared/remote-runtime/relay/mobile-relay-mint-failure'
import { allowsManagedRelay } from '../../../../shared/remote-runtime/pairing/phone-route-policy'

type GetPairingQr = typeof window.api.mobile.getPairingQR
type PairingQrRequest = Parameters<GetPairingQr>[0]
type PairingQrResult = Awaited<ReturnType<GetPairingQr>>

/**
 * Asks for a pairing code. When the gateway service cannot take part, the person still gets a code that
 * works on their own network and gateways, with the reason the service was left out, without permanently
 * locking the paired phone row to `same-network`.
 */
export async function requestPairingQr(
  request: PairingQrRequest,
  options: { withoutServiceOnFailure: boolean }
): Promise<{ result: PairingQrResult; serviceFailure: MobileRelayMintFailure | null }> {
  const relayWanted = request?.routePolicy
    ? allowsManagedRelay(request.routePolicy)
    : request?.connectionMode === 'automatic'
  const result = await window.api.mobile.getPairingQR(request)
  if (result.available) {
    const omittedServiceFailure =
      options.withoutServiceOnFailure && relayWanted ? (result.relayFailure ?? null) : null
    return { result, serviceFailure: omittedServiceFailure }
  }
  if (
    !options.withoutServiceOnFailure ||
    !relayWanted ||
    result.reason !== 'relay_mint_failed' ||
    !result.relayFailure
  ) {
    return { result, serviceFailure: null }
  }
  const local = await window.api.mobile.getPairingQR({
    ...request,
    connectionMode: 'local-only',
    ...(request?.routePolicy ? { routePolicy: request.routePolicy } : {}),
    localFallback: true
  })
  return local.available
    ? { result: local, serviceFailure: result.relayFailure }
    : { result, serviceFailure: null }
}

/** `requestPairingQr` for a screen that shows the reason itself: the latest request decides what is shown. */
export function usePairingQrRequest(): {
  request: (request: PairingQrRequest) => Promise<PairingQrResult>
  serviceFailure: MobileRelayMintFailure | null
} {
  const serviceSaved = useGatewayService().host !== null
  const [serviceFailure, setServiceFailure] = useState<MobileRelayMintFailure | null>(null)
  const latest = useRef(0)
  const request = useCallback(
    async (params: PairingQrRequest): Promise<PairingQrResult> => {
      const id = ++latest.current
      const answer = await requestPairingQr(params, { withoutServiceOnFailure: serviceSaved })
      if (id === latest.current) {
        setServiceFailure(answer.serviceFailure)
      }
      return answer.result
    },
    [serviceSaved]
  )
  return { request, serviceFailure }
}
