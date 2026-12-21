import { useEffect, useRef } from 'react'
import {
  canMintMobilePairingOffer,
  type MobilePairingConnectionMode
} from '../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'
import {
  allowsManagedRelay,
  canMintPhoneRoutePolicy,
  type PhoneRoutePolicy
} from '../../../../shared/remote-runtime/pairing/phone-route-policy'

type MutableRef<T> = { current: T }

/** Keep QR policy aligned with mode/policy/auth changes, including other windows; Relay sign-out clears instead of falling back to local-only. */
export function useMobilePairingQrInvalidation(params: {
  connectionMode: MobilePairingConnectionMode
  routePolicy?: PhoneRoutePolicy
  hasOwnGateway?: boolean
  customGatewayService?: boolean
  signedIn: boolean
  pairLoading: boolean
  hasGeneratedRef: MutableRef<boolean>
  pairingRequestIdRef: MutableRef<number>
  setPairQrDataUrl: (value: string | null) => void
  setPairQrSize: (value: number | null) => void
  setPairingUrl: (value: string | null) => void
  setPairingQrError: (value: boolean) => void
  setPairLoading: (value: boolean) => void
  setRelayMintFailure?: (value: null) => void
  regenerate: (
    mode: MobilePairingConnectionMode,
    opts: { rotate: boolean; routePolicy?: PhoneRoutePolicy }
  ) => void
}): void {
  const {
    connectionMode,
    routePolicy,
    hasOwnGateway = false,
    customGatewayService = false,
    signedIn,
    pairLoading,
    hasGeneratedRef,
    pairingRequestIdRef,
    setPairQrDataUrl,
    setPairQrSize,
    setPairingUrl,
    setPairingQrError,
    setPairLoading,
    setRelayMintFailure,
    regenerate
  } = params
  const wasSignedInRef = useRef(signedIn)
  const policyKey = routePolicy ?? connectionMode
  // Distinguish new cross-window mode/policy preferences from changes already handled here.
  const handledPolicyKeyRef = useRef<string>(policyKey)

  const canMintCurrent = routePolicy
    ? canMintPhoneRoutePolicy({ routePolicy, signedIn, customGatewayService, hasOwnGateway })
    : canMintMobilePairingOffer({ connectionMode, signedIn, customGatewayService })

  // On Relay auth changes, clear old QR/loading; sign-in may remint, but sign-out cannot silently mint a local-only code.
  useEffect(() => {
    const wasSignedIn = wasSignedInRef.current
    wasSignedInRef.current = signedIn
    const relayWanted = routePolicy
      ? allowsManagedRelay(routePolicy)
      : connectionMode === 'automatic'
    if (!relayWanted || !hasGeneratedRef.current || wasSignedIn === signedIn) {
      return
    }
    pairingRequestIdRef.current += 1
    hasGeneratedRef.current = false
    setPairingUrl(null)
    setPairingQrError(false)
    setPairQrDataUrl(null)
    setPairQrSize(null)
    setRelayMintFailure?.(null)
    if (signedIn && canMintCurrent) {
      // Rotate after sign-in because the token cleared at sign-out may already have been exposed.
      regenerate(connectionMode, { rotate: true, routePolicy })
    } else {
      setPairLoading(false)
    }
  }, [
    canMintCurrent,
    connectionMode,
    routePolicy,
    signedIn,
    hasGeneratedRef,
    pairingRequestIdRef,
    setPairQrDataUrl,
    setPairQrSize,
    setPairingUrl,
    setPairingQrError,
    setPairLoading,
    setRelayMintFailure,
    regenerate
  ])

  // Invalidate late old-policy responses before reminting; the preference is already saved, so do not write it back across windows.
  useEffect(() => {
    if (policyKey === handledPolicyKeyRef.current) {
      return
    }
    handledPolicyKeyRef.current = policyKey
    pairingRequestIdRef.current += 1
    const shouldRegenerate = hasGeneratedRef.current || pairLoading
    hasGeneratedRef.current = false
    setPairingUrl(null)
    setPairingQrError(false)
    setPairQrDataUrl(null)
    setPairQrSize(null)
    setRelayMintFailure?.(null)
    if (shouldRegenerate && canMintCurrent) {
      // Main rotates once on mode/policy mismatch so windows reacting to the same preference share one new token.
      regenerate(connectionMode, { rotate: false, routePolicy })
    } else {
      setPairLoading(false)
    }
  }, [
    canMintCurrent,
    connectionMode,
    policyKey,
    routePolicy,
    pairLoading,
    hasGeneratedRef,
    pairingRequestIdRef,
    setPairQrDataUrl,
    setPairQrSize,
    setPairingUrl,
    setPairingQrError,
    setPairLoading,
    setRelayMintFailure,
    regenerate
  ])
}
