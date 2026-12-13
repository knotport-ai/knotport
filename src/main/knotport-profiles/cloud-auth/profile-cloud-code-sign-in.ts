import type { ConnectCurrentKnotportProfileResult } from '../../../shared/knotport-profiles/knotport-profiles'
import type { KnotportCloudAuthConfig } from './profile-cloud-auth-config'
import { exchangeKnotportCloudAuthCode } from './profile-cloud-client'
import { beginCloudConnectAttempt } from './profile-cloud-connect-attempts'
import type { KnotportCloudAuthorizationCode } from './profile-cloud-pkce'
import { getCurrentKnotportProfileAuthStatus } from './profile-cloud-org-linking'
import {
  commitExchangedCloudSession,
  type CloudSessionCommitGuards
} from '../cloud-session/profile-cloud-session-commit'
import { ensureActiveKnotportProfile } from '../profile-index-store'
import { loadOrCreateHostInstallationId } from '../../runtime/hosts/platform-probe/host-descriptor'

/** Redeems a code whose browser leg ran on another device; the verifier never left this host. */
export async function signInCurrentKnotportProfileWithCode(
  userDataPath: string,
  config: KnotportCloudAuthConfig,
  code: KnotportCloudAuthorizationCode,
  guards: CloudSessionCommitGuards = {}
): Promise<ConnectCurrentKnotportProfileResult> {
  const active = ensureActiveKnotportProfile(userDataPath)
  const attempt = beginCloudConnectAttempt()
  const auth = () => getCurrentKnotportProfileAuthStatus(userDataPath)
  let exchange: Awaited<ReturnType<typeof exchangeKnotportCloudAuthCode>>
  try {
    exchange = await exchangeKnotportCloudAuthCode(config, {
      ...code,
      localProfileId: active.profile.id,
      // Created if missing: a first sign-in may come before anything else wrote it.
      machineId: await loadOrCreateHostInstallationId(userDataPath).catch(() => null)
    })
  } catch (error) {
    return {
      status: 'failed',
      auth: auth(),
      error: error instanceof Error ? error.message : String(error)
    }
  }
  const outcome = await commitExchangedCloudSession({
    config,
    profileId: active.profile.id,
    userDataPath,
    attempt,
    exchange,
    guards
  })
  if (outcome.status === 'cancelled') {
    return { status: 'cancelled', auth: auth() }
  }
  if (outcome.status === 'refused') {
    return { status: 'failed', auth: auth(), error: outcome.error }
  }
  return {
    status: 'connected',
    auth: auth(),
    activeProfileId: outcome.list.activeProfileId,
    profiles: outcome.list.profiles
  }
}
