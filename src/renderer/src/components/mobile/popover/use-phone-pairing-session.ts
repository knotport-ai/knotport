import { useGatewayService } from '../use-gateway-service'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import type { PairingNetworkInterface } from '../../../../../shared/remote-runtime/pairing/pairing-address-auto-selection'
import type { MobilePairingConnectionMode } from '../../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'
import {
  allowsManagedRelay,
  connectionModeForRoutePolicy,
  type PhoneRoutePolicy
} from '../../../../../shared/remote-runtime/pairing/phone-route-policy'
import type { MobileRelayMintFailure } from '../../../../../shared/remote-runtime/relay/mobile-relay-mint-failure'
import { useMobilePairingRoutePolicy } from '../use-mobile-pairing-route-policy'
import { useMobilePairingGeneration } from '../use-mobile-pairing-generation'
import { useMobilePairingQrInvalidation } from '../use-mobile-pairing-qr-invalidation'
import { usePairingOfferExpiry } from '../use-pairing-offer-expiry'
import { useMobileRelayMintRecovery } from '../use-mobile-relay-status'
import {
  type MobilePairingAddressChange,
  useMobilePairingAddressPreference
} from '../use-mobile-pairing-address-preference'

export type PhonePairingSession = ReturnType<typeof usePhonePairingSession>

/**
 * The pairing offer behind the popover's Pair tab. It lives as long as the popover is open, and mints only while
 * `active` (the Pair tab is in front) so a glance at the Paired tab never rotates a code a phone is scanning.
 */
export function usePhonePairingSession({
  active,
  hasOwnGateway = false
}: {
  active: boolean
  hasOwnGateway?: boolean
}) {
  const [pairQrDataUrl, setPairQrDataUrl] = useState<string | null>(null)
  const [pairQrSize, setPairQrSize] = useState<number | null>(null)
  const [pairingUrl, setPairingUrl] = useState<string | null>(null)
  const [pairExpiresAt, setPairExpiresAt] = useState<number | null>(null)
  const [pairingQrError, setPairingQrError] = useState(false)
  const [relayMintFailure, setRelayMintFailure] = useState<MobileRelayMintFailure | null>(null)
  const [pairLoading, setPairLoading] = useState(false)
  const [serviceFailure, setServiceFailure] = useState<MobileRelayMintFailure | null>(null)
  const gatewayService = useGatewayService()
  const customGatewayService = gatewayService.host !== null && !gatewayService.official
  const signedIn = useAppStore((state) => state.knotportProfileAuthStatus?.state === 'connected')
  const refreshAuthStatus = useAppStore((state) => state.fetchKnotportProfileAuthStatus)
  const {
    routePolicy,
    setRoutePolicy,
    canMint: canGenerate,
    relayBlocked
  } = useMobilePairingRoutePolicy({ hasOwnGateway })
  const connectionMode: MobilePairingConnectionMode = connectionModeForRoutePolicy(routePolicy)
  const [networkInterfaces, setNetworkInterfaces] = useState<PairingNetworkInterface[]>([])
  const pairingAddressChangeRef = useRef<(change: MobilePairingAddressChange) => void>(() => {})
  const notifyPairingAddressChange = useCallback(
    (change: MobilePairingAddressChange): void => pairingAddressChangeRef.current(change),
    []
  )
  const {
    selectedAddress,
    selectedAddressIsCustom,
    customAddresses,
    selectAddress,
    selectCustomAddress,
    removeCustomAddress,
    selectAddressAfterRefresh
  } = useMobilePairingAddressPreference({
    networkInterfaces,
    onSelectionInvalidated: notifyPairingAddressChange
  })
  const [refreshingNetworkInterfaces, setRefreshingNetworkInterfaces] = useState(false)
  const hasGeneratedRef = useRef(false)
  const pairingRequestIdRef = useRef(0)
  // Gate minting on this visit’s settled lookup; a shared busy flag cannot distinguish overlapping requests.
  const [pairingFlowVisit, setPairingFlowVisit] = useState(0)
  const [addressedFlowVisit, setAddressedFlowVisit] = useState<number | null>(null)
  const pairingAddressSettled = addressedFlowVisit === pairingFlowVisit
  const networkInterfacesRequestIdRef = useRef(0)
  const mountedRef = useMountedRef()

  const { generatePairing } = useMobilePairingGeneration({
    connectionMode,
    routePolicy,
    hasOwnGateway,
    signedIn,
    selectedAddress,
    mountedRef,
    hasGeneratedRef,
    pairingRequestIdRef,
    setPairQrDataUrl,
    setPairQrSize,
    setPairingUrl,
    setPairExpiresAt,
    setPairingQrError,
    setPairLoading,
    setRelayMintFailure,
    refreshAuthStatus,
    gatewayService: gatewayService.host !== null,
    customGatewayService,
    setServiceFailure
  })
  useLayoutEffect(() => {
    pairingAddressChangeRef.current = ({ address, source }) => {
      if (source === 'user') {
        if (canGenerate) {
          void generatePairing(true, address ?? '')
        }
        return
      }
      if (source === 'refresh') {
        if (hasGeneratedRef.current && canGenerate) {
          void generatePairing(true, address)
        }
        return
      }
      const shouldRegenerate = hasGeneratedRef.current || pairLoading
      pairingRequestIdRef.current += 1
      hasGeneratedRef.current = false
      setPairQrDataUrl(null)
      setPairQrSize(null)
      setPairingUrl(null)
      setPairingQrError(false)
      setRelayMintFailure(null)
      setPairLoading(false)
      if (shouldRegenerate && canGenerate) {
        void generatePairing(true, address ?? '')
      }
    }
  }, [canGenerate, generatePairing, pairLoading])

  const changeRoutePolicy = useCallback(
    (nextPolicy: PhoneRoutePolicy): void => {
      if (nextPolicy === routePolicy) {
        return
      }
      setRelayMintFailure(null)
      setRoutePolicy(nextPolicy)
    },
    [routePolicy, setRoutePolicy]
  )

  const changeConnectionMode = useCallback(
    (nextMode: MobilePairingConnectionMode): void => {
      changeRoutePolicy(nextMode === 'local-only' ? 'same-network' : 'auto')
    },
    [changeRoutePolicy]
  )

  const copyRelayDiagnostics = useCallback(async (): Promise<void> => {
    if (relayMintFailure == null) {
      return
    }
    // Why: users share this payload — the selected address would leak a LAN/Tailscale IP or hostname.
    const payload = {
      kind: 'mobile_pairing_relay_failure',
      preferredConnectionMode: connectionMode,
      preferredRoutePolicy: routePolicy,
      failure: relayMintFailure,
      at: new Date().toISOString()
    }
    try {
      await window.api.ui.writeClipboardText(JSON.stringify(payload, null, 2))
      if (mountedRef.current) {
        toast.success(
          translate('auto.components.mobile.MobilePage.diagnosticsCopied', 'Diagnostics copied')
        )
      }
    } catch {
      if (mountedRef.current) {
        toast.error(
          translate(
            'auto.components.mobile.MobilePage.diagnosticsCopyFailed',
            'Failed to copy diagnostics'
          )
        )
      }
    }
  }, [connectionMode, mountedRef, relayMintFailure, routePolicy])

  useMobilePairingQrInvalidation({
    connectionMode,
    routePolicy,
    hasOwnGateway,
    customGatewayService,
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
    regenerate: (mode, opts) => void generatePairing(opts.rotate, undefined, mode, opts.routePolicy)
  })

  // The Paired tab keeps relayMintFailure, so gate recovery on the tab that shows it.
  const relayMintFailureShown = active && allowsManagedRelay(routePolicy)
  useMobileRelayMintRecovery({
    failure: relayMintFailureShown ? (relayMintFailure ?? serviceFailure) : null,
    busy: pairLoading,
    onRecover: () => void generatePairing(true)
  })

  const loadNetworkInterfaces = useCallback(async () => {
    const requestId = ++networkInterfacesRequestIdRef.current
    const visit = pairingFlowVisit
    if (mountedRef.current) {
      setRefreshingNetworkInterfaces(true)
    }
    try {
      const result = await window.api.mobile.listNetworkInterfaces()
      // Only the latest lookup may move the address; stale selection changes would remint over the advertised offer.
      if (mountedRef.current && requestId === networkInterfacesRequestIdRef.current) {
        setNetworkInterfaces(result.interfaces)
        selectAddressAfterRefresh(result.interfaces)
      }
    } catch {
      // Network list is non-critical; the QR will still mint with default routing.
    } finally {
      // Only the newest request can settle its visit; older completions must not release minting or roll the marker back.
      if (mountedRef.current && requestId === networkInterfacesRequestIdRef.current) {
        setAddressedFlowVisit(visit)
        setRefreshingNetworkInterfaces(false)
      }
    }
  }, [mountedRef, pairingFlowVisit, selectAddressAfterRefresh])

  useEffect(() => {
    if (!active) {
      return
    }
    void loadNetworkInterfaces()
  }, [active, loadNetworkInterfaces])

  const beforeCustomAddressChange = useCallback(
    async (address: string): Promise<boolean> => {
      if (!canGenerate) {
        return true
      }
      try {
        const result = await window.api.mobile.getPairingQR({
          address,
          connectionMode,
          routePolicy
        })
        return result.available && result.qrDataUrl !== null
      } catch {
        return false
      }
    },
    [canGenerate, connectionMode, routePolicy]
  )

  const copyPairingLink = useCallback(async () => {
    if (!pairingUrl) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(pairingUrl)
      if (mountedRef.current) {
        toast.success(
          translate('auto.components.mobile.MobilePage.3c1f7168bb', 'Pairing code copied')
        )
      }
    } catch (err) {
      console.error('writeClipboardText failed', err)
      if (mountedRef.current) {
        toast.error(
          translate('auto.components.mobile.MobilePage.6a66e38943', 'Failed to copy pairing code')
        )
      }
    }
  }, [mountedRef, pairingUrl])

  // Auto-mint once this visit's prerequisites settle; explicit regeneration owns subsequent mints.
  useEffect(() => {
    if (!active || hasGeneratedRef.current) {
      return
    }
    // Wait for sign-in or LAN/own-gateway; signed-out Relay must not advertise a local-only QR under the Relay label.
    if (!canGenerate) {
      return
    }
    // Wait for this visit’s address before minting or its replacement could rotate away the just-created credential.
    if (!pairingAddressSettled) {
      return
    }
    void generatePairing(false)
  }, [active, canGenerate, generatePairing, pairingAddressSettled])

  // Refresh only a code on screen; the old one stays valid for a phone mid-scan.
  const pairingCodeShown = active && pairingUrl != null
  usePairingOfferExpiry(pairingCodeShown ? pairExpiresAt : null, () => void generatePairing(false))

  // A code is single-use: once a phone pairs, the next visit must mint a fresh one without flashing the spent code.
  const beginPairingVisit = useCallback((): void => {
    pairingRequestIdRef.current += 1
    setPairLoading(false)
    setPairingFlowVisit((visit) => visit + 1)
    hasGeneratedRef.current = false
    setPairQrDataUrl(null)
    setPairQrSize(null)
    setPairingUrl(null)
    setPairingQrError(false)
    setRelayMintFailure(null)
  }, [])

  // Show address waiting as busy separately from pairLoading, or a mode switch could regenerate before address resolution.
  const awaitingPairingAddress = active && canGenerate && !pairingAddressSettled

  return {
    pairQrDataUrl,
    pairQrSize,
    pairingUrl,
    pairingQrError,
    pairLoading: pairLoading || awaitingPairingAddress,
    relayMintFailure:
      allowsManagedRelay(routePolicy) && pairQrDataUrl == null ? relayMintFailure : null,
    /** The code on screen leaves the gateway service out, for this reason. */
    serviceFailure: gatewayService.usable && pairingUrl != null ? serviceFailure : null,
    connectionMode,
    routePolicy,
    relayBlocked,
    canGeneratePairing: canGenerate,
    networkInterfaces,
    customAddresses,
    selectedAddress,
    selectedAddressIsCustom,
    refreshingNetworkInterfaces,
    beginPairingVisit,
    changeConnectionMode,
    changeRoutePolicy,
    regeneratePairing: () => void generatePairing(true),
    copyPairingLink: () => void copyPairingLink(),
    copyRelayDiagnostics: () => void copyRelayDiagnostics(),
    useLan: () => changeRoutePolicy('same-network'),
    refreshNetworkInterfaces: () => void loadNetworkInterfaces(),
    selectAddress,
    selectCustomAddress,
    removeCustomAddress,
    beforeCustomAddressChange
  }
}
