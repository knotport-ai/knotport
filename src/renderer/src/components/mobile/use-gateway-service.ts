import { useAppStore } from '@/store'
import { useKnotportTeamFeatureBlocked } from '@/lib/knotport-team-policy'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import {
  gatewayServiceHost,
  isKnotportGatewayService
} from '../../../../shared/gateway/gateway-service-address'

export type GatewayService = {
  /** The saved service's host, or null when none is set up. */
  host: string | null
  /** The saved service is the gateway Knotport runs, not an address the person typed. */
  official: boolean
  /** The team's policy turned the service off. */
  blocked: boolean
  /** The service runs on the Knotport account, and nobody is signed in to it. */
  needsSignIn: boolean
  /** Whether a pairing code can carry the service: set up, authorized and allowed. */
  usable: boolean
}

/** The gateway service saved in settings. How it is doing is `useGatewayServiceHealth`. */
export function useGatewayService(): GatewayService {
  const host = useAppStore((s) => gatewayServiceHost(s.settings?.mobileGatewayServiceUrl))
  const official = useAppStore((s) => isKnotportGatewayService(s.settings?.mobileGatewayServiceUrl))
  const signedIn = useAppStore((s) => s.knotportProfileAuthStatus?.state === 'connected')
  const blocked = useKnotportTeamFeatureBlocked(KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)
  // Self-hosted custom gateways use their own operator `kgk_` key rather than Knotport Cloud sign-in.
  const needsSignIn = official && !signedIn
  return { host, official, blocked, needsSignIn, usable: host !== null && !needsSignIn && !blocked }
}
