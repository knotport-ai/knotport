import type { KnotportCloudAuthConfig } from '../../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { ensureActiveKnotportProfile } from '../../../knotport-profiles/profile-index-store'
import { readFreshKnotportCloudSession } from '../../../knotport-profiles/cloud-session/profile-cloud-session-refresh'
import { readGatewayServiceKey } from '../../gateway/gateway-service-key-store'
import { relayAuthConfigAt } from '../session-lifecycle/relay-renewal-origin'
import type { RelayAuthContext } from './relay-auth-identity'

export async function readRelayAuthContext(
  authConfig: KnotportCloudAuthConfig,
  userDataPath: string,
  // A director-provided origin for the session refresh (relay token renewal); see RelayRenewalOrigin.
  authOrigin?: string
): Promise<RelayAuthContext | null> {
  // Self-hosted custom gateways authenticate solely with an operator-issued `kgk_` key; never read
  // or forward the user's primary Knotport Cloud `accessToken`.
  if (authConfig.relayGatewayMode === 'custom') {
    const gatewayKey = readGatewayServiceKey(userDataPath)
    if (!gatewayKey) {
      return null
    }
    const keyOwner = `custom-gateway:${authConfig.relayDirectorUrl}`
    return {
      identity: {
        userId: keyOwner,
        profileId: keyOwner,
        organizationId: ''
      },
      accessToken: gatewayKey,
      relayEntitled: true
    }
  }

  const active = ensureActiveKnotportProfile(userDataPath)
  if (!active.profile.cloud) {
    return null
  }
  const effectiveAuthOrigin = authConfig.relayGatewayMode ? undefined : authOrigin
  const session = await readFreshKnotportCloudSession(
    effectiveAuthOrigin ? relayAuthConfigAt(authConfig, effectiveAuthOrigin) : authConfig,
    active,
    userDataPath
  )
  if (session.status !== 'found') {
    return null
  }
  // Refresh/org selection can change linkage; derive identity from post-refresh profile state.
  const refreshed = ensureActiveKnotportProfile(userDataPath)
  const cloud = refreshed.profile.cloud
  if (!cloud || refreshed.profile.id !== active.profile.id) {
    return null
  }
  return {
    identity: {
      userId: cloud.userId,
      profileId: cloud.cloudProfileId,
      organizationId: cloud.activeOrgId ?? ''
    },
    accessToken: session.session.accessToken,
    // Managed Knotport Gateway always enforces server-verified `relay.use` entitlement & device confirmation.
    relayEntitled: session.session.capabilities.flags['relay.use'] === true
  }
}
