import { useCallback, useState } from 'react'
import { useAppStore } from '@/store'
import { useGatewayManagesPairing } from './use-gateway-manages-pairing'
import { useGatewayService } from './use-gateway-service'
import { useKnotportTeamFeatureBlocked } from '@/lib/knotport-team-policy'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import {
  canMintMobilePairingOffer,
  nextMobilePairingConnectionMode,
  resolveMobilePairingConnectionMode,
  type MobilePairingConnectionMode
} from '../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'

/** Resolve persisted mode and sign-in consistently across the Phone popover and MobilePane. */
export function useMobilePairingConnectionMode(): [
  MobilePairingConnectionMode,
  React.Dispatch<React.SetStateAction<MobilePairingConnectionMode>>
] {
  const savedConnectionMode = useAppStore((s) => s.settings?.mobilePairingConnectionMode)
  const signedIn = useAppStore((s) => s.knotportProfileAuthStatus?.state === 'connected')
  const relayBlocked = useKnotportTeamFeatureBlocked(KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)
  const gatewayManaged = useGatewayManagesPairing()
  const service = useGatewayService()
  const customGatewayService = service.host !== null && !service.official
  const [connectionMode, setConnectionMode] = useState<MobilePairingConnectionMode>(() =>
    resolveMobilePairingConnectionMode(savedConnectionMode, { signedIn, customGatewayService })
  )
  const [resolvedFrom, setResolvedFrom] = useState({
    savedConnectionMode,
    signedIn,
    customGatewayService
  })
  if (
    resolvedFrom.savedConnectionMode !== savedConnectionMode ||
    resolvedFrom.signedIn !== signedIn ||
    resolvedFrom.customGatewayService !== customGatewayService
  ) {
    const previousSaved = resolvedFrom.savedConnectionMode
    setResolvedFrom({ savedConnectionMode, signedIn, customGatewayService })
    setConnectionMode((current) =>
      nextMobilePairingConnectionMode({
        current,
        previousSaved,
        saved: savedConnectionMode,
        signedIn,
        customGatewayService
      })
    )
  }
  // Preserve explicit user `local-only` selection even when a gateway service is configured, while
  // preventing live Relay status churn from flipping the chosen mode.
  if (service.host !== null) {
    return [service.usable ? connectionMode : 'local-only', setConnectionMode]
  }
  // A code without Relay still carries the gateway's internet route.
  return [relayBlocked || gatewayManaged ? 'local-only' : connectionMode, setConnectionMode]
}

export function useCanMintMobilePairing(): (
  mode: MobilePairingConnectionMode,
  options?: { fresh?: boolean }
) => boolean {
  const signedIn = useAppStore((s) => s.knotportProfileAuthStatus?.state === 'connected')
  const service = useGatewayService()
  const customGatewayService = service.host !== null && !service.official
  return useCallback(
    (mode, options) => {
      const effectiveSignedIn = options?.fresh
        ? useAppStore.getState().knotportProfileAuthStatus?.state === 'connected'
        : signedIn
      return canMintMobilePairingOffer({
        connectionMode: mode,
        signedIn: effectiveSignedIn,
        customGatewayService
      })
    },
    [customGatewayService, signedIn]
  )
}
