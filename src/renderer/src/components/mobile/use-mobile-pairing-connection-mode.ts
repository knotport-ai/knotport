import { useState } from 'react'
import { useAppStore } from '@/store'
import { useGatewayManagesPairing } from './use-gateway-manages-pairing'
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
  // A code without Relay still carries the gateway's internet route.
  return [relayBlocked || gatewayManaged ? 'local-only' : connectionMode, setConnectionMode]
}
