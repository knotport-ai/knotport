import { useCallback, useState } from 'react'
import { useAppStore } from '@/store'
import { useGatewayService } from './use-gateway-service'
import { useGatewayServiceAvailability } from './use-gateway-service-availability'
import { useKnotportTeamFeatureBlocked } from '@/lib/knotport-team-policy'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import {
  canMintPhoneRoutePolicy,
  connectionModeForRoutePolicy,
  isPhoneRoutePolicy,
  resolvePhoneRoutePolicy,
  type PhoneRoutePolicy
} from '../../../../shared/remote-runtime/pairing/phone-route-policy'

/**
 * Resolves and updates the user-chosen phone pairing route policy across Desktop pairing surfaces,
 * keeping legacy `mobilePairingConnectionMode` synchronized for older callers.
 */
export function useMobilePairingRoutePolicy(options: { hasOwnGateway: boolean }): {
  routePolicy: PhoneRoutePolicy
  setRoutePolicy: (next: PhoneRoutePolicy) => void
  canMint: boolean
  relayBlocked: boolean
  relayAuthorized: boolean
} {
  const { hasOwnGateway } = options
  const savedPolicy = useAppStore((s) => s.settings?.mobilePairingRoutePolicy)
  const savedConnectionMode = useAppStore((s) => s.settings?.mobilePairingConnectionMode)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const signedIn = useAppStore((s) => s.knotportProfileAuthStatus?.state === 'connected')
  const relayBlocked = useKnotportTeamFeatureBlocked(KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)
  const service = useGatewayService()
  const customGatewayService = service.host !== null && !service.official
  const relayAuthorized = !relayBlocked && (signedIn || customGatewayService)

  const [routePolicy, setLocalRoutePolicy] = useState<PhoneRoutePolicy>(() =>
    resolvePhoneRoutePolicy({
      savedPolicy,
      savedConnectionMode,
      signedIn: !relayBlocked && signedIn,
      customGatewayService,
      hasOwnGateway
    })
  )
  const [resolvedFrom, setResolvedFrom] = useState({
    savedPolicy,
    savedConnectionMode,
    relayAuthorized,
    hasOwnGateway
  })

  if (
    resolvedFrom.savedPolicy !== savedPolicy ||
    resolvedFrom.savedConnectionMode !== savedConnectionMode ||
    resolvedFrom.relayAuthorized !== relayAuthorized ||
    resolvedFrom.hasOwnGateway !== hasOwnGateway
  ) {
    const prevSaved = resolvedFrom.savedPolicy
    const prevMode = resolvedFrom.savedConnectionMode
    setResolvedFrom({ savedPolicy, savedConnectionMode, relayAuthorized, hasOwnGateway })
    if (prevSaved !== savedPolicy && isPhoneRoutePolicy(savedPolicy)) {
      setLocalRoutePolicy(savedPolicy)
    } else if (prevMode !== savedConnectionMode && savedConnectionMode !== undefined) {
      setLocalRoutePolicy(savedConnectionMode === 'local-only' ? 'same-network' : 'auto')
    } else if (resolvedFrom.hasOwnGateway !== hasOwnGateway) {
      setLocalRoutePolicy(
        resolvePhoneRoutePolicy({
          savedPolicy,
          savedConnectionMode,
          signedIn: !relayBlocked && signedIn,
          customGatewayService,
          hasOwnGateway
        })
      )
    } else if (!hasOwnGateway && !relayAuthorized && routePolicy !== 'same-network') {
      // Keep explicit user pick when signed out so sign-in prompt stays visible; only coerce if Relay is team-blocked.
      if (relayBlocked) {
        setLocalRoutePolicy('same-network')
      }
    }
  }

  const availability = useGatewayServiceAvailability(service.host === null)
  // Signing in would lead nowhere yet, so a signed-out computer pairs on its own network instead of asking.
  const nothingToSignInTo =
    !hasOwnGateway &&
    !relayAuthorized &&
    service.host === null &&
    availability !== null &&
    availability !== 'available'
  const effectivePolicy: PhoneRoutePolicy = nothingToSignInTo
    ? 'same-network'
    : relayBlocked && routePolicy === 'knotport-cloud'
      ? hasOwnGateway
        ? 'own-gateway'
        : 'same-network'
      : relayBlocked && routePolicy === 'auto' && !hasOwnGateway
        ? 'same-network'
        : routePolicy

  const setRoutePolicy = useCallback(
    (next: PhoneRoutePolicy): void => {
      setLocalRoutePolicy(next)
      void updateSettings({
        mobilePairingRoutePolicy: next,
        mobilePairingConnectionMode: connectionModeForRoutePolicy(next)
      })
    },
    [updateSettings]
  )

  const canMint = canMintPhoneRoutePolicy({
    routePolicy: effectivePolicy,
    signedIn: !relayBlocked && signedIn,
    customGatewayService,
    hasOwnGateway
  })

  return {
    routePolicy: effectivePolicy,
    setRoutePolicy,
    canMint,
    relayBlocked,
    relayAuthorized
  }
}
