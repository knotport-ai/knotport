import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '../../../store/index'
import { useMountedRef } from '@/hooks/useMountedRef'
import {
  getPairedMobileDevicesSnapshot,
  usePairedMobileDevices
} from '../../mobile/paired-mobile-devices'
import { useMobilePairingDevicePolling } from '../../mobile/pairing/mobile-pairing-device-polling'
import { useMobilePairedDeviceRevocation } from './pairing/use-mobile-paired-device-revocation'
import { useMobilePairingOffer } from './pairing/use-mobile-pairing-offer'
import type { PairingNetworkInterface } from '../../../../../shared/remote-runtime/pairing/pairing-address-auto-selection'
import { MobileGatewayPanel } from '../../mobile/MobileGatewayPanel'
import { usePairingQrRequest } from '../../mobile/pairing-qr-request'
import { GatewayServiceNotice } from '../../mobile/GatewayServiceNotice'
import { MachineNameField } from '../../machine-identity/MachineNameField'
import { MobilePairingQrSection } from './pairing/MobilePairingQrSection'
import { MobilePairedDevicesSection } from './pairing/MobilePairedDevicesSection'
import { MobileAutoRestoreFitSection } from './MobileAutoRestoreFitSection'
import { PhoneRouteRow } from '../../mobile/popover/PhoneRouteRow'
import { MobilePairingSetupSection } from './pairing/MobilePairingSetupSection'
import { MobileRelayMintFailureNotice } from '../../mobile/mobile-relay-mint-failure-notice'
import { WindowsFirewallNotice } from '../../mobile/WindowsFirewallNotice'
import { NoticeSlot } from '../../ui/notice-slot'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import {
  allowsManagedRelay,
  connectionModeForRoutePolicy,
  type PhoneRoutePolicy
} from '../../../../../shared/remote-runtime/pairing/phone-route-policy'
import { useMobilePairingRoutePolicy } from '../../mobile/use-mobile-pairing-route-policy'
import { useMobileGatewayStatus } from '../../mobile/use-mobile-gateway-status'
import { useMobilePairingAddressPreference } from '../../mobile/use-mobile-pairing-address-preference'
import { usePairingOfferExpiry } from '../../mobile/use-pairing-offer-expiry'
import { useMobileRelayMintRecovery } from '../../mobile/use-mobile-relay-status'
import { MOBILE_SETTING_ANCHORS, shouldOpenMobilePairingAddress } from './mobile-pane-search'
import { copyMobileRelayDiagnostics } from './mobile-relay-diagnostics'

type PairingAnswer = Awaited<ReturnType<typeof window.api.mobile.getPairingQR>>

/** Checked before a code is shown at all: the timer that takes it away runs only after it was. */
function arrivedExpired(answer: PairingAnswer): boolean {
  return answer.available && typeof answer.expiresAt === 'number' && answer.expiresAt <= Date.now()
}

export function MobilePane(): React.JSX.Element {
  const t = useTranslate()
  const autoRestoreFitMs = useAppStore((s) => s.settings?.mobileAutoRestoreFitMs ?? null)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const {
    offer,
    failure: relayMintFailure,
    loading,
    replaced,
    begin,
    isCurrent,
    settle,
    drop: dropOffer,
    invalidate: invalidatePairing
  } = useMobilePairingOffer()
  const [networkInterfaces, setNetworkInterfaces] = useState<PairingNetworkInterface[]>([])
  const [refreshingNetworkInterfaces, setRefreshingNetworkInterfaces] = useState(false)
  const [codeCopied, setCodeCopied] = useState(false)
  const [deviceCountAtQr, setDeviceCountAtQr] = useState<number | null>(null)
  const { request: requestQr, serviceFailure } = usePairingQrRequest()
  const settingsSearchQuery = useAppStore((state) => state.settingsSearchQuery)
  const gatewayChangeRef = useRef<() => void>(() => {})
  const onGatewayChanged = useCallback(() => {
    gatewayChangeRef.current()
  }, [])
  const gatewayState = useMobileGatewayStatus(onGatewayChanged)
  const hasOwnGateway = Boolean(gatewayState.status?.link)
  const {
    routePolicy,
    setRoutePolicy,
    canMint: canGenerate,
    relayBlocked
  } = useMobilePairingRoutePolicy({ hasOwnGateway })
  const connectionMode = connectionModeForRoutePolicy(routePolicy)
  // Distinguish cross-window policy sync from this window’s own changes.
  const handledPolicyRef = useRef(routePolicy)
  const renewedExpiryRef = useRef<number | null>(null)
  const mountedRef = useMountedRef()
  const {
    devices,
    loaded: devicesLoaded,
    error: devicesSnapshotError,
    refresh: refreshDevices
  } = usePairedMobileDevices({ refreshOnMount: false })
  const [devicesLoadError, setDevicesLoadError] = useState(false)
  const [retryingDevices, setRetryingDevices] = useState(false)
  const revokeDevice = useMobilePairedDeviceRevocation(refreshDevices)

  const invalidatePairingAddress = useCallback(() => invalidatePairing(), [invalidatePairing])
  useEffect(() => {
    gatewayChangeRef.current = invalidatePairingAddress
  }, [invalidatePairingAddress])
  const {
    selectedAddress,
    selectedAddressIsCustom,
    customAddresses,
    selectAddress: handleSelectedAddressChange,
    selectCustomAddress: handleCustomAddressSelect,
    removeCustomAddress: handleCustomAddressRemove,
    selectAddressAfterRefresh
  } = useMobilePairingAddressPreference({
    networkInterfaces,
    onSelectionInvalidated: invalidatePairingAddress
  })

  const loadDevices = useCallback(async () => {
    try {
      await refreshDevices()
      if (mountedRef.current) {
        setDevicesLoadError(false)
      }
    } catch {
      // Device-list failure must not block pairing, but surface it instead of claiming zero phones.
      if (mountedRef.current) {
        setDevicesLoadError(true)
      }
    }
  }, [mountedRef, refreshDevices])

  const retryLoadDevices = useCallback(() => {
    setRetryingDevices(true)
    void refreshDevices({ force: true })
      .then(() => {
        if (mountedRef.current) {
          setDevicesLoadError(false)
        }
      })
      .catch(() => {
        if (mountedRef.current) {
          setDevicesLoadError(true)
        }
      })
      .finally(() => {
        if (mountedRef.current) {
          setRetryingDevices(false)
        }
      })
  }, [mountedRef, refreshDevices])

  const loadNetworkInterfaces = useCallback(
    async (opts: { notifyOnError?: boolean } = {}) => {
      setRefreshingNetworkInterfaces(true)
      try {
        const result = await window.api.mobile.listNetworkInterfaces()
        if (mountedRef.current) {
          setNetworkInterfaces(result.interfaces)
          selectAddressAfterRefresh(result.interfaces)
        }
      } catch {
        if (opts.notifyOnError && mountedRef.current) {
          toast.error(
            translate(
              'auto.components.settings.MobilePane.d714614dbf',
              'Failed to refresh network interfaces'
            )
          )
        }
      } finally {
        if (mountedRef.current) {
          setRefreshingNetworkInterfaces(false)
        }
      }
    },
    [mountedRef, selectAddressAfterRefresh]
  )

  const generateQR = useCallback(
    async (opts: { rotate?: boolean; routePolicyOverride?: PhoneRoutePolicy } = {}) => {
      const preferredPolicy = opts.routePolicyOverride ?? routePolicy
      const preferredMode = connectionModeForRoutePolicy(preferredPolicy)
      if (!opts.routePolicyOverride && !canGenerate) {
        return
      }
      // Takes the code on screen away: from here on it may stop working at any moment.
      const request = begin({ rotate: opts.rotate === true })
      try {
        const query = {
          ...(selectedAddress ? { address: selectedAddress } : {}),
          connectionMode: preferredMode,
          routePolicy: preferredPolicy,
          gatewayRoutes: true
        }
        let result = await requestQr({ ...query, ...(request.rotate ? { rotate: true } : {}) })
        if (arrivedExpired(result) && mountedRef.current && isCurrent(request)) {
          // The computer slept through the code's whole life. Asked once more, the host makes a new one.
          result = await requestQr(query)
        }
        // Ignore an answer for an account, policy or address that is no longer the current one.
        if (!isCurrent(request)) {
          return
        }
        if (arrivedExpired(result)) {
          throw new Error('The pairing code had expired when it arrived')
        }
        if (result.available) {
          useAppStore.getState().recordFeatureInteraction('mobile-pairing')
          if (mountedRef.current) {
            settle(request, {
              offer: {
                qrDataUrl: result.qrDataUrl,
                qrSize: result.qrSize,
                pairingUrl: result.pairingUrl,
                expiresAt: result.expiresAt ?? null,
                endpoint: result.endpoint
              }
            })
            setDeviceCountAtQr(getPairedMobileDevicesSnapshot().length)
            setCodeCopied(false)
            void loadDevices()
          }
        } else if (mountedRef.current) {
          if (result.reason === 'relay_mint_failed' && result.relayFailure) {
            settle(request, { failure: result.relayFailure })
            // Reread likely revoked auth so guidance can offer sign-in rather than futile retries.
            void useAppStore.getState().fetchKnotportProfileAuthStatus()
          } else {
            settle(request, {})
            // Prefer host-provided guidance across all unavailable paths.
            toast.error(
              result.guidance ??
                translate(
                  'auto.components.settings.MobilePane.cb9067c1c1',
                  'WebSocket transport is not running'
                )
            )
          }
        }
      } catch {
        if (mountedRef.current && isCurrent(request)) {
          settle(request, {})
          toast.error(
            translate(
              'auto.components.settings.MobilePane.e3c427e020',
              'Failed to generate QR code'
            )
          )
        }
      }
    },
    [
      begin,
      canGenerate,
      isCurrent,
      loadDevices,
      mountedRef,
      requestQr,
      routePolicy,
      selectedAddress,
      settle
    ]
  )

  const changeRoutePolicy = useCallback(
    (nextPolicy: PhoneRoutePolicy) => {
      if (nextPolicy === routePolicy) {
        return
      }
      handledPolicyRef.current = nextPolicy
      setRoutePolicy(nextPolicy)
      // Recover Relay failures through immediate LAN minting; main can choose the default address.
      const shouldRecoverWithLan = relayMintFailure != null && nextPolicy === 'same-network'
      // Main rotates old-policy codes on mode mismatch; avoid arming a duplicate rotate.
      invalidatePairing({ armRotate: false })
      if (shouldRecoverWithLan) {
        void generateQR({ rotate: false, routePolicyOverride: 'same-network' })
      }
    },
    [generateQR, invalidatePairing, relayMintFailure, routePolicy, setRoutePolicy]
  )

  const copyRelayDiagnostics = useCallback(async (): Promise<void> => {
    if (relayMintFailure == null) {
      return
    }
    await copyMobileRelayDiagnostics({
      connectionMode,
      failure: relayMintFailure,
      selectedAddress,
      isMounted: () => mountedRef.current
    })
  }, [connectionMode, mountedRef, relayMintFailure, selectedAddress])

  // Invalidate cross-window policy changes without writing settings back and creating a sync loop.
  useEffect(() => {
    if (routePolicy === handledPolicyRef.current) {
      return
    }
    handledPolicyRef.current = routePolicy
    invalidatePairing({ armRotate: false })
  }, [routePolicy, invalidatePairing])

  useEffect(() => {
    void loadNetworkInterfaces()
  }, [loadNetworkInterfaces])
  useEffect(() => {
    void loadDevices()
  }, [loadDevices])

  useMobileRelayMintRecovery({
    failure: allowsManagedRelay(routePolicy) ? relayMintFailure : null,
    busy: loading,
    onRecover: () => void generateQR({ rotate: true })
  })

  const expiresAt = offer?.expiresAt ?? null
  // Renews ahead of expiry, once for each expiry: an answer due again at once is left to run out.
  usePairingOfferExpiry(expiresAt, () => {
    if (canGenerate && renewedExpiryRef.current !== expiresAt) {
      renewedExpiryRef.current = expiresAt
      void generateQR()
    }
  })
  // Whatever became of the renewal, no code stays past its end.
  usePairingOfferExpiry(expiresAt, dropOffer, 0)
  const replaceExpiredCode = (): void => {
    void generateQR()
    dropOffer()
  }
  // A code on its way in place of another keeps the page as that one had it.
  const hasQrCode = offer ? offer.qrDataUrl !== null : replaced?.picture === true
  const hasCode = offer !== null || replaced !== null

  useMobilePairingDevicePolling({
    deviceCountAtQr,
    currentDeviceCount: devices.length,
    loadDevices
  })

  return (
    <>
      {/* empty:hidden drops the row (and its rule) when the field renders nothing on web clients. */}
      <div data-settings-row="" className="py-4 empty:hidden">
        <MachineNameField id="mobile-machine-name" />
      </div>

      <div id={MOBILE_SETTING_ANCHORS.pairing} data-settings-row="" className="space-y-6 py-4">
        <MobilePairingSetupSection
          connectionMode={connectionMode}
          canGenerate={canGenerate}
          addressDisclosureForcedOpen={shouldOpenMobilePairingAddress(settingsSearchQuery)}
          gatewayManaged={false}
          connectionPathControl={
            <PhoneRouteRow
              onRouteChanged={invalidatePairingAddress}
              routePolicy={routePolicy}
              onRoutePolicyChange={changeRoutePolicy}
              relayBlocked={relayBlocked}
              serviceFailed={hasCode && serviceFailure != null}
              gatewayState={gatewayState}
            />
          }
          networkInterfaces={networkInterfaces}
          customAddresses={customAddresses}
          selectedAddress={selectedAddress}
          selectedAddressIsCustom={selectedAddressIsCustom}
          onSelectedAddressChange={handleSelectedAddressChange}
          onCustomAddressSelect={handleCustomAddressSelect}
          onCustomAddressRemove={handleCustomAddressRemove}
          refreshingNetworkInterfaces={refreshingNetworkInterfaces}
          onRefreshNetworkInterfaces={() => void loadNetworkInterfaces({ notifyOnError: true })}
          loading={loading}
          hasQrCode={hasQrCode}
          showGenerateAction={relayMintFailure == null && canGenerate}
          onGenerateQr={() => void generateQR({ rotate: hasQrCode })}
        />

        {/* Each notice brings the space below it, so the code slides down rather than jumping. */}
        <NoticeSlot
          open={relayMintFailure != null && allowsManagedRelay(routePolicy)}
          className="mb-0"
        >
          {relayMintFailure != null ? (
            <div className="pb-6">
              <MobileRelayMintFailureNotice
                failure={relayMintFailure}
                onUseLan={() => changeRoutePolicy('same-network')}
                onRetry={() => void generateQR({ rotate: true })}
                onCopyDiagnostics={() => void copyRelayDiagnostics()}
                busy={loading}
              />
            </div>
          ) : null}
        </NoticeSlot>

        <NoticeSlot open={hasCode && serviceFailure != null} className="mb-0">
          <div className="pb-6">
            <GatewayServiceNotice
              failure={serviceFailure}
              busy={loading}
              onRetry={() => void generateQR({ rotate: true })}
            />
          </div>
        </NoticeSlot>
        <span className="sr-only" role="status" aria-live="polite">
          {offer !== null
            ? t('auto.components.settings.MobilePane.pairingCodeReady', 'Pairing code ready')
            : ''}
        </span>

        <div>
          <MobilePairingQrSection
            qrDataUrl={offer?.qrDataUrl ?? null}
            qrSize={offer?.qrSize ?? null}
            qrError={offer !== null && offer.qrDataUrl === null}
            pairingUrl={offer?.pairingUrl ?? null}
            expiresAt={expiresAt}
            endpoint={offer?.endpoint ?? null}
            refreshesAutomatically={expiresAt !== null || replaced?.expires === true}
            loading={loading}
            replacing={replaced !== null}
            codeCopied={codeCopied}
            onExpired={replaceExpiredCode}
            onCodeCopiedChange={setCodeCopied}
          />

          <WindowsFirewallNotice
            pairingReady={hasCode}
            address={selectedAddress}
            usingRelay={connectionMode === 'automatic'}
            className="mt-6"
          />
        </div>
      </div>

      <div id={MOBILE_SETTING_ANCHORS.gateways} data-settings-row="" className="py-4">
        <MobileGatewayPanel onChanged={invalidatePairingAddress} />
      </div>

      <div id={MOBILE_SETTING_ANCHORS.devices} data-settings-row="" className="py-4">
        <MobilePairedDevicesSection
          devices={devices}
          loading={!devicesLoaded && !devicesLoadError && !devicesSnapshotError}
          loadError={devicesLoadError || devicesSnapshotError}
          retrying={retryingDevices}
          onRetry={retryLoadDevices}
          hasQrCode={hasQrCode}
          onRevokeDevice={(deviceId) => void revokeDevice(deviceId)}
        />
      </div>

      <div data-settings-row="" className="py-4">
        <MobileAutoRestoreFitSection
          autoRestoreFitMs={autoRestoreFitMs}
          onAutoRestoreFitChange={(ms) => void updateSettings({ mobileAutoRestoreFitMs: ms })}
        />
      </div>
    </>
  )
}
