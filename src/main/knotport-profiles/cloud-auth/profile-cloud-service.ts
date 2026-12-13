import type {
  ConnectCurrentKnotportProfileResult,
  ConnectKnotportAccountArgs,
  SignOutCurrentKnotportProfileResult
} from '../../../shared/knotport-profiles/knotport-profiles'
import { ensureActiveKnotportProfile } from '../profile-index-store'
import {
  getKnotportCloudAuthConfig,
  isKnotportCloudDevAuthEnabled
} from './profile-cloud-auth-config'
import {
  invalidateCloudSessionChanges,
  readCloudSession,
  signOutCloudSession
} from '../cloud-session/profile-cloud-session-owner'
import { exchangeKnotportCloudAuthCode, revokeKnotportCloudSession } from './profile-cloud-client'
import { beginKnotportCloudPkceFlow, type KnotportCloudBrowserReturn } from './profile-cloud-pkce'
import { knotportCloudCallbackOutcomeOf } from './profile-cloud-callback-page'
import { unlinkKnotportProfileFromCloud } from './profile-cloud-index'
import {
  clearAllSavedKnotportAccounts,
  upsertSavedKnotportAccount
} from '../cloud-session/saved-knotport-accounts-store'

import { readCurrentActiveSessionAsync } from './profile-cloud-account-state'
import { connectDevKnotportCloudProfile } from './profile-cloud-dev-service'
import { getKnotportProfileAuthStatusFromProfile } from './profile-cloud-auth-status'

import {
  endKnotportCloudSignInProgress,
  setKnotportCloudSignInLink,
  startKnotportCloudSignInProgress
} from './profile-cloud-sign-in-progress'
import { clearRelayRegionPreferenceCache } from '../../runtime/mobile-cloud-relay/region-selection/relay-region-preference'

import './profile-cloud-capability-refresh'
import {
  commitExchangedCloudSession,
  type CloudSessionCommitGuards
} from '../cloud-session/profile-cloud-session-commit'
import * as connectAttempts from './profile-cloud-connect-attempts'
import { loadOrCreateHostInstallationId } from '../../runtime/hosts/platform-probe/host-descriptor'
import { getCurrentKnotportProfileAuthStatus } from './profile-cloud-org-linking'

function invalidateOutstandingCloudConnectAttempts(): number {
  const epoch = connectAttempts.supersedeCloudConnectAttempts()
  endKnotportCloudSignInProgress()
  return epoch
}

export async function connectCurrentKnotportProfile(
  userDataPath: string,
  openBrowser: (url: string) => Promise<void>,
  mayCommit?: CloudSessionCommitGuards['mayCommit'],
  options?: ConnectKnotportAccountArgs
): Promise<ConnectCurrentKnotportProfileResult> {
  const active = ensureActiveKnotportProfile(userDataPath)
  if (isKnotportCloudDevAuthEnabled()) {
    const list = connectDevKnotportCloudProfile(active, userDataPath)
    const auth = getCurrentKnotportProfileAuthStatus(userDataPath)
    const devSession = await readCurrentActiveSessionAsync(active.profile.id, userDataPath)
    if (auth.cloud && devSession.status === 'found') {
      await upsertSavedKnotportAccount(active.profile.id, userDataPath, {
        cloud: auth.cloud,
        session: devSession.session,
        touchLastActive: true
      })
    }
    return {
      status: 'connected',
      auth,
      activeProfileId: list.activeProfileId,
      profiles: list.profiles
    }
  }

  const configState = getKnotportCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getKnotportProfileAuthStatusFromProfile(active, userDataPath)
    }
  }

  const attempt = connectAttempts.beginCloudConnectAttempt()
  const browserWait = new AbortController()
  startKnotportCloudSignInProgress(attempt, () => browserWait.abort())
  let respondToBrowser: KnotportCloudBrowserReturn['respond'] | undefined
  const finish = (
    result: ConnectCurrentKnotportProfileResult
  ): ConnectCurrentKnotportProfileResult => {
    respondToBrowser?.(knotportCloudCallbackOutcomeOf(result))
    return result
  }
  try {
    const code = await beginKnotportCloudPkceFlow(configState.config, active.profile.id, {
      openBrowser,
      signal: browserWait.signal,
      prompt: options?.prompt,
      onAuthorizeUrl: (link) => setKnotportCloudSignInLink(attempt, link)
    })
    respondToBrowser = code.respond
    setKnotportCloudSignInLink(attempt, null)
    if (connectAttempts.isCloudConnectAttemptSuperseded(attempt)) {
      return finish({
        status: 'cancelled',
        auth: getCurrentKnotportProfileAuthStatus(userDataPath)
      })
    }
    const exchange = await exchangeKnotportCloudAuthCode(configState.config, {
      ...code,
      localProfileId: active.profile.id,
      machineId: await loadOrCreateHostInstallationId(userDataPath).catch(() => null)
    })
    const outcome = await commitExchangedCloudSession({
      config: configState.config,
      profileId: active.profile.id,
      userDataPath,
      attempt,
      exchange,
      guards: { mayCommit }
    })
    if (outcome.status === 'cancelled') {
      return finish({
        status: 'cancelled',
        auth: getCurrentKnotportProfileAuthStatus(userDataPath)
      })
    }
    if (outcome.status === 'refused') {
      return finish({
        status: 'failed',
        auth: getCurrentKnotportProfileAuthStatus(userDataPath),
        error: outcome.error
      })
    }
    return finish({
      status: 'connected',
      auth: getCurrentKnotportProfileAuthStatus(userDataPath),
      activeProfileId: outcome.list.activeProfileId,
      profiles: outcome.list.profiles
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (
      message === 'knotport_cloud_auth_timeout' &&
      connectAttempts.isNewestCloudConnectAttempt(attempt)
    ) {
      return finish({
        status: 'timed-out',
        auth: getCurrentKnotportProfileAuthStatus(userDataPath)
      })
    }
    if (
      message === 'knotport_cloud_auth_timeout' ||
      message === 'knotport_cloud_auth_denied' ||
      message === 'knotport_cloud_auth_cancelled'
    ) {
      return finish({
        status: 'cancelled',
        auth: getCurrentKnotportProfileAuthStatus(userDataPath)
      })
    }
    return finish({
      status: 'failed',
      auth: getCurrentKnotportProfileAuthStatus(userDataPath),
      error: message
    })
  } finally {
    endKnotportCloudSignInProgress(attempt)
  }
}

export async function signOutCurrentKnotportProfile(
  userDataPath: string
): Promise<SignOutCurrentKnotportProfileResult> {
  const signOutEpoch = invalidateOutstandingCloudConnectAttempts()
  const active = ensureActiveKnotportProfile(userDataPath)
  const configState = getKnotportCloudAuthConfig()
  const session = readCloudSession(active.profile.id, userDataPath)
  const savedSessions = await clearAllSavedKnotportAccounts(active.profile.id, userDataPath)
  invalidateCloudSessionChanges(active.profile.id, userDataPath)
  if (!isKnotportCloudDevAuthEnabled() && configState.configured) {
    const tokens = new Map<string, (typeof savedSessions)[number]>()
    if (session.status === 'found') {
      tokens.set(session.session.refreshToken, session.session)
    }
    for (const saved of savedSessions) {
      tokens.set(saved.refreshToken, saved)
    }
    await Promise.all(
      [...tokens.values()].map((entry) =>
        revokeKnotportCloudSession(configState.config, entry).catch(() => undefined)
      )
    )
  }
  if (connectAttempts.cloudConnectLinkEpoch() > signOutEpoch) {
    const current = ensureActiveKnotportProfile(userDataPath)
    return {
      status: 'signed-out',
      auth: getCurrentKnotportProfileAuthStatus(userDataPath),
      activeProfileId: current.index.activeProfileId,
      profiles: current.index.profiles
    }
  }
  signOutCloudSession(active.profile.id, userDataPath)
  const list = unlinkKnotportProfileFromCloud(active.profile.id, userDataPath)
  try {
    clearRelayRegionPreferenceCache(userDataPath)
  } catch {
    // A leftover latency cache must not fail the sign-out itself.
  }
  return {
    status: 'signed-out',
    auth: getCurrentKnotportProfileAuthStatus(userDataPath),
    activeProfileId: list.activeProfileId,
    profiles: list.profiles
  }
}
