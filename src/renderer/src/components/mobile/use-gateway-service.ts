import { useAppStore } from '@/store'
import { useKnotportTeamFeatureBlocked } from '@/lib/knotport-team-policy'
import { KNOTPORT_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/knotport-profiles/knotport-cloud-team-policy'
import {
  gatewayServiceHost,
  isKnotportGatewayService
} from '../../../../shared/gateway/gateway-service-address'
import type { MobileRelayStatus } from '../../../../shared/remote-runtime/relay/mobile-relay-status'
import type { Translate } from '@/i18n/use-translate'
import { useMobileRelayStatus } from './use-mobile-relay-status'

export type GatewayServiceState =
  | 'sign-in'
  | 'blocked'
  | 'connected'
  | 'connecting'
  | 'ready'
  | 'idle'

export type GatewayService = {
  /** The saved service's host, or null when none is set up. */
  host: string | null
  /** The saved service is the gateway Knotport runs, not an address the person typed. */
  official: boolean
  /** Whether a pairing code can carry the service: set up, authorized and allowed. */
  usable: boolean
  state: GatewayServiceState
}

const STATE_OF_RELAY: Record<MobileRelayStatus, GatewayServiceState> = {
  registered: 'connected',
  connecting: 'connecting',
  draining: 'connecting',
  standby: 'ready',
  offline: 'idle'
}

/** The gateway service saved in settings and how this computer stands with it. */
export function useGatewayService(): GatewayService {
  const host = useAppStore((s) => gatewayServiceHost(s.settings?.mobileGatewayServiceUrl))
  const official = useAppStore((s) => isKnotportGatewayService(s.settings?.mobileGatewayServiceUrl))
  const signedIn = useAppStore((s) => s.knotportProfileAuthStatus?.state === 'connected')
  const blocked = useKnotportTeamFeatureBlocked(KNOTPORT_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)
  const { status } = useMobileRelayStatus()
  // Self-hosted custom gateways use their own operator `kgk_` key rather than Knotport Cloud sign-in.
  const requiresCloudSignIn = official && !signedIn
  const state: GatewayServiceState = blocked
    ? 'blocked'
    : requiresCloudSignIn
      ? 'sign-in'
      : STATE_OF_RELAY[status]
  return { host, official, usable: host !== null && !requiresCloudSignIn && !blocked, state }
}

export function gatewayServiceStateLabel(state: GatewayServiceState, t: Translate): string {
  switch (state) {
    case 'connected':
      return t('components.mobile.gateways.service.connected', 'Connected')
    case 'connecting':
      return t('components.mobile.gateways.service.connecting', 'Connecting…')
    case 'ready':
      return t('components.mobile.gateways.service.ready', 'Ready')
    case 'sign-in':
      return t('components.mobile.gateways.service.signIn', 'Sign in to use')
    case 'blocked':
      return t('components.mobile.gateways.service.blocked', 'Turned off by your team')
    default:
      return t('components.mobile.gateways.service.idle', 'Not connected')
  }
}
