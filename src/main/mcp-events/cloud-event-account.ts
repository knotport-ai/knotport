// Who this host is signed in to Knotport Cloud as, and how its event server is reached as them. It
// goes by the same sign-in as every other Cloud call, so all of them end together.
import {
  getActiveKnotportSessionAccount,
  isActiveManagedAuthBlocked
} from '../knotport-profiles/cloud-auth/active-team-capabilities'
import {
  getKnotportCloudAuthConfig,
  isKnotportCloudDevAuthEnabled
} from '../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { getKnotportProfileAuthStatusFromProfileAsync } from '../knotport-profiles/cloud-auth/profile-cloud-auth-status'
import { takeCloudSessionTicket } from '../knotport-profiles/cloud-session/profile-cloud-session-owner'
import {
  readFreshKnotportCloudSession,
  refreshAfterRejectedAccessToken
} from '../knotport-profiles/cloud-session/profile-cloud-session-refresh'
import type { KnotportCloudSession } from '../knotport-profiles/cloud-session/profile-cloud-session-store'
import { readExistingActiveKnotportProfile } from '../knotport-profiles/profile-index-store'
import { mainSessionFetch } from '../network/main-session-fetch'
import type { McpEventConnectionResolver } from './mcp-event-connection'
import { McpEventError } from './mcp-event-failure'
import type { McpEventServerKey } from './mcp-event-types'

export type CloudEventAccount = {
  apiBaseUrl: string
  userId: string
  profileId: string
  /** Counts the profile's sign-ins: a new one, also as the same account, has another number, and a
   *  renewed token keeps it. */
  signIn: number
}

export function cloudEventServer({
  apiBaseUrl
}: Pick<CloudEventAccount, 'apiBaseUrl'>): McpEventServerKey {
  return { kind: 'knotport-cloud', serverId: apiBaseUrl }
}

/** Null while signed out, or while the organization's policy blocks this host. */
export async function cloudEventAccount(userDataPath: string): Promise<CloudEventAccount | null> {
  const configured = getKnotportCloudAuthConfig()
  // The development sign-in has no session a server would take.
  if (!configured.configured || isKnotportCloudDevAuthEnabled()) {
    return null
  }
  const active = await readExistingActiveKnotportProfile(userDataPath)
  if (!active) {
    return null
  }
  const profileId = active.profile.id
  // Taken before the session is read, so one that is replaced meanwhile no longer holds.
  const { generation: signIn } = takeCloudSessionTicket(profileId, userDataPath)
  const auth = await getKnotportProfileAuthStatusFromProfileAsync(active, userDataPath)
  return auth.state === 'connected' && auth.cloud && !auth.managedGate?.blocked
    ? { apiBaseUrl: configured.config.apiBaseUrl, userId: auth.cloud.userId, profileId, signIn }
    : null
}

/** Whether the host is still signed in as it was then, and still may be. Known from memory, so it can
 *  be asked right before anything is sent. */
export function cloudSignInHolds(
  userDataPath: string,
  { profileId, signIn, userId }: CloudEventAccount
): boolean {
  return (
    takeCloudSessionTicket(profileId, userDataPath).generation === signIn &&
    getActiveKnotportSessionAccount() === userId &&
    !isActiveManagedAuthBlocked()
  )
}

/** How the event server is reached for one sign-in, and by nobody once it has ended or changed. */
export function cloudEventConnections(
  userDataPath: string,
  account: CloudEventAccount
): McpEventConnectionResolver {
  // What the server was last given, so that a session it refused is the one renewed.
  let given: KnotportCloudSession | undefined
  return async (_source, reason, signal) => {
    // Asked again after each wait, also before a failed renewal is tried again: a session is not even
    // renewed once its sign-out has begun.
    const holds = (): boolean => !signal.aborted && cloudSignInHolds(userDataPath, account)
    const configured = getKnotportCloudAuthConfig()
    if (!configured.configured || !holds()) {
      return null
    }
    const { config } = configured
    const active = await readExistingActiveKnotportProfile(userDataPath)
    if (!holds()) {
      return null
    }
    if (active?.profile.id !== account.profileId) {
      throw new Error('The Knotport profile could not be read just now.')
    }
    const read =
      reason === 'refresh' && given
        ? await refreshAfterRejectedAccessToken(config, active, userDataPath, given, {
            isWanted: holds
          })
        : await readFreshKnotportCloudSession(config, active, userDataPath, { isWanted: holds })
    if (!holds()) {
      return null
    }
    if (read.status !== 'found') {
      // Still signed in: it was renewed a moment ago, or replaced while it was read.
      throw new Error('The Knotport Cloud sign-in could not be read just now.')
    }
    given = read.session
    return {
      url: `${account.apiBaseUrl}/mcp`,
      headers: { authorization: `Bearer ${given.accessToken}` },
      principalKey: account.userId,
      fetch: async (input, init) => {
        if (!holds()) {
          throw new McpEventError({ kind: 'closed', message: 'The sign-in has ended.' })
        }
        return mainSessionFetch(input, init)
      }
    }
  }
}
