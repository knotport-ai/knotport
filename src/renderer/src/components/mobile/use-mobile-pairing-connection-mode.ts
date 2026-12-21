import { useState } from 'react'
import { useAppStore } from '@/store'
import { useGatewayManagesPairing } from './use-gateway-manages-pairing'
import { useGatewayService } from './use-gateway-service'
import { useKnotportTeamFeatureBlocked } from '@/lib/knotport-team-policy'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import {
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
  const [connectionMode, setConnectionMode] = useState<MobilePairingConnectionMode>(() =>
    resolveMobilePairingConnectionMode(savedConnectionMode, { signedIn })
  )
  const [resolvedFrom, setResolvedFrom] = useState({ savedConnectionMode, signedIn })
  if (
    resolvedFrom.savedConnectionMode !== savedConnectionMode ||
    resolvedFrom.signedIn !== signedIn
  ) {
    const previousSaved = resolvedFrom.savedConnectionMode
    setResolvedFrom({ savedConnectionMode, signedIn })
    setConnectionMode((current) =>
      nextMobilePairingConnectionMode({
        current,
        previousSaved,
        saved: savedConnectionMode,
        signedIn
      })
    )
  }
  // A saved gateway service decides the mode by itself: what the relay is doing at the moment must
  // never switch it, or a failing service would mint a new code on every change of its status.
  if (service.host !== null) {
    return [service.usable ? 'automatic' : 'local-only', setConnectionMode]
  }
  // A code without Relay still carries the gateway's internet route.
  return [relayBlocked || gatewayManaged ? 'local-only' : connectionMode, setConnectionMode]
}
