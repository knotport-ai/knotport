import type { KnotportCloudAuthConfig } from '../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import {
  exchangeKnotportCloudAuthCode,
  revokeKnotportCloudSession
} from '../knotport-profiles/cloud-auth/profile-cloud-client'
import { beginKnotportCloudPkceFlow } from '../knotport-profiles/cloud-auth/profile-cloud-pkce'
import { commitExchangedCloudSession } from '../knotport-profiles/cloud-session/profile-cloud-session-commit'
import {
  sessionFromExchange,
  signOutCloudSession
} from '../knotport-profiles/cloud-session/profile-cloud-session-owner'
import { readConfirmedDesktopSession } from '../knotport-profiles/cloud-session/profile-cloud-session-exchange'
import {
  readKnotportCloudSession,
  saveKnotportCloudSession
} from '../knotport-profiles/cloud-session/profile-cloud-session-store'
import type {
  DesktopWindowProfileSession,
  VerifiedDesktopWindowSignIn
} from './desktop-window-authority'
import { attachmentUnavailable } from './mac-desktop-attachment-client'

export function desktopWindowSecondarySignIn(options: {
  config: KnotportCloudAuthConfig
  profile: DesktopWindowProfileSession
  allowsAccount: (account: { userId: string; cloudProfileId: string }) => boolean
  hostKeyId: string
  isCurrent: () => boolean
  openBrowser: (url: string) => Promise<void>
}) {
  const { config, profile, allowsAccount, hostKeyId, isCurrent } = options
  const { profileId, userDataPath } = profile
  let signingIn = false
  return {
    async signIn(signal: AbortSignal) {
      const admission = profile.botWindowAdmission
      if (!isCurrent() || signingIn || (profile.primaryJoin && !admission)) {
        throw attachmentUnavailable()
      }
      signingIn = true
      let code: Awaited<ReturnType<typeof beginKnotportCloudPkceFlow>> | undefined
      let committed = false
      try {
        code = await beginKnotportCloudPkceFlow(config, profileId, {
          openBrowser: options.openBrowser,
          prompt: 'login',
          signal
        })
        signal.throwIfAborted()
        const exchange = await exchangeKnotportCloudAuthCode(
          config,
          { ...code, localProfileId: profileId },
          {
            canonicalHostKeyId: hostKeyId
          }
        )
        const confirmed = readConfirmedDesktopSession(
          exchange.confirmedSession,
          exchange.cloud.userId
        )
        if (
          signal.aborted ||
          !isCurrent() ||
          profile.botWindowAdmission !== admission ||
          !allowsAccount(exchange.cloud) ||
          !confirmed ||
          (profile.acceptsSignIn && !profile.acceptsSignIn(confirmed)) ||
          exchange.expiresAt <= Date.now()
        ) {
          void revokeKnotportCloudSession(config, sessionFromExchange(exchange)).catch(() => {})
          throw attachmentUnavailable()
        }
        const result = await commitExchangedCloudSession({
          config,
          profileId,
          userDataPath,
          secondary: true,
          botWindowAdmission: admission,
          exchange,
          guards: {
            signal,
            requireSealedStorage: true,
            mayCommit: () =>
              isCurrent() &&
              profile.botWindowAdmission === admission &&
              allowsAccount(exchange.cloud) &&
              (!profile.acceptsSignIn || profile.acceptsSignIn(confirmed))
                ? null
                : 'The enrolled secondary profile changed.'
          }
        })
        if (result.status !== 'committed') {
          throw attachmentUnavailable()
        }
        committed = true
        const respond = code.respond
        return {
          accessToken: exchange.accessToken,
          expiresAt: exchange.expiresAt,
          respond(outcome: Parameters<typeof respond>[0]) {
            signingIn = false
            respond(outcome)
          }
        }
      } finally {
        if (!committed) {
          signingIn = false
          code?.respond(
            signal.aborted
              ? { status: 'cancelled' }
              : { status: 'failed', error: attachmentUnavailable().message }
          )
        }
      }
    },
    changeReconnect(signIn: VerifiedDesktopWindowSignIn, epoch?: string): void {
      const result = readKnotportCloudSession(profileId, userDataPath, { diskOnly: true })
      if (
        !isCurrent() ||
        result.status !== 'found' ||
        result.persistence !== 'encrypted' ||
        (profile.botWindowAdmission !== undefined &&
          result.session.botWindowAdmission !== profile.botWindowAdmission) ||
        result.session.identity?.userId !== signIn.accountId ||
        !allowsAccount(result.session.identity) ||
        result.session.confirmedSession?.appSignInId !== signIn.appSignInId ||
        result.session.confirmedSession.deviceId !== signIn.deviceId ||
        result.session.accessToken !== signIn.auth.accessToken
      ) {
        throw attachmentUnavailable()
      }
      const { botWindowRepresentation: _previous, ...session } = result.session
      saveKnotportCloudSession(
        profileId,
        userDataPath,
        {
          ...session,
          ...(epoch
            ? { botWindowRepresentation: { hostKeyId, appSignInId: signIn.appSignInId, epoch } }
            : {})
        },
        { requireSealed: true }
      )
    },
    async signOutPrimary(signIn: VerifiedDesktopWindowSignIn): Promise<void> {
      if (!profile.primaryJoin || !profile.botWindowAdmission || !profile.acceptsSignIn?.(signIn)) {
        throw attachmentUnavailable()
      }
      const result = readKnotportCloudSession(profileId, userDataPath, { diskOnly: true })
      if (
        result.status !== 'found' ||
        result.persistence !== 'encrypted' ||
        result.session.botWindowAdmission !== profile.botWindowAdmission ||
        result.session.accessToken !== signIn.auth.accessToken
      ) {
        throw attachmentUnavailable()
      }
      try {
        this.changeReconnect(signIn)
        signOutCloudSession(profileId, userDataPath)
      } finally {
        await revokeKnotportCloudSession(config, result.session)
      }
    }
  }
}

export type DesktopWindowSecondarySignIn = ReturnType<typeof desktopWindowSecondarySignIn>
