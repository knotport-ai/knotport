import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import { BotWindowRepresentationChangedError } from '../bots/shared-groups/bot-host-window-registration'
import { getRuntimeSourceStamp } from '../runtime/hosts/platform-probe/host-descriptor'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { getDesktopOwnerCommandSigner } from '../security/owner-command-signer'
import { getActivePreviewBotEnrollment } from '../people/chat/chat-service-slot'
import { openAttachedPeopleWindow } from './attached-people'
import { attachmentHandshake } from './mac-desktop-window-handshake'
import { WINDOW_RESUME_DENIED, type WindowResumeScope } from './mac-desktop-window-wire'
import type { DesktopWindowRepresentations } from './desktop-window-representation'
import type { DesktopWindowSecondarySignIn } from './desktop-window-secondary-sign-in'
import {
  bindDesktopOwnerWindowLease,
  type DesktopOwnerWindowConnection
} from './desktop-owner-window'
import {
  cloudProfileWindowSignIn,
  createDesktopWindowAuthority,
  matchesDesktopWindowResumeScope,
  type DesktopWindowProfileSession,
  type VerifiedDesktopWindowSignIn
} from './desktop-window-authority'

import {
  attachmentUnavailable,
  bindPeer,
  type MacDesktopOwnerEnrollment,
  type MacDesktopPeerChannel
} from './mac-desktop-attachment-client'
export {
  connectMacDesktopAttachment,
  type MacDesktopClientChannel,
  type MacDesktopOwnerEnrollment,
  type MacDesktopPeerChannel,
  type MacDesktopWindowLease
} from './mac-desktop-attachment-client'

export { acceptMacDesktopAttachment } from './mac-desktop-window-handshake'

/** The admitted native launcher supplies the live enrollment and verified per-window sign-in. */
export function acceptConfirmedMacDesktopAttachment(
  options: {
    channel: MacDesktopPeerChannel
    clientCodeRequirement: string
    runtime: KnotportRuntimeService
    currentEnrollment: () => MacDesktopOwnerEnrollment | null
    registration: Pick<BotHostRegistration, 'confirmWindowRepresentation' | 'renewWindowRoute'>
    representations?: DesktopWindowRepresentations
    secondary?: DesktopWindowSecondarySignIn
  } & (
    | { profileSession: DesktopWindowProfileSession; currentSignIn?: never }
    | { currentSignIn: () => VerifiedDesktopWindowSignIn | null; profileSession?: never }
  )
) {
  const { channel, runtime, currentEnrollment, registration } = options
  try {
    if (hasAppEnvironment() && getAppEnvironment().isPackaged() && !options.profileSession) {
      throw attachmentUnavailable()
    }
    const requirePeer = bindPeer(channel, options.clientCodeRequirement)
    requirePeer()
    const enrollment = currentEnrollment()
    const stamp = getRuntimeSourceStamp(runtime)
    if (!enrollment || !stamp || enrollment.sourceId !== stamp.sourceId) {
      throw attachmentUnavailable()
    }
    const { hostKeyId, sourceId } = enrollment
    const source = { sourceId, runtimeId: stamp.incarnation }
    let withdrawn = false
    let activeWindow: DesktopOwnerWindowConnection | undefined
    let stopClose: (() => void) | undefined
    const isAdmitted = () => {
      requirePeer()
      const current = getRuntimeSourceStamp(runtime)
      return (
        !withdrawn &&
        currentEnrollment() === enrollment &&
        enrollment.hostKeyId === hostKeyId &&
        enrollment.sourceId === sourceId &&
        current?.sourceId === sourceId &&
        current.incarnation === source.runtimeId &&
        getDesktopOwnerCommandSigner().canonicalBotHostKeyId() === hostKeyId
      )
    }
    const { secondary } = options
    const profile = options.profileSession
    const primaryJoin = profile?.primaryJoin === true
    let readSignIn = profile ? cloudProfileWindowSignIn(profile) : options.currentSignIn
    const bindSignIn = (initial: VerifiedDesktopWindowSignIn) => () => {
      const current = isAdmitted() ? readSignIn() : null
      return current &&
        current.binding === initial.binding &&
        current.accountId === initial.accountId &&
        current.deviceId === initial.deviceId &&
        current.appSignInId === initial.appSignInId &&
        current.auth.baseUrl === initial.auth.baseUrl &&
        current.accessTokenExpiresAt > Date.now()
        ? current
        : null
    }
    const representations = options.representations
    const cancel = new AbortController()
    let authority: ReturnType<typeof createDesktopWindowAuthority> | undefined
    let stopWatching: (() => void) | undefined
    const revoke = () => {
      if (!withdrawn) {
        withdrawn = true
        cancel.abort()
        authority?.revoke()
        stopWatching?.()
        stopClose?.()
        activeWindow?.close()
        channel.close()
      }
    }
    stopClose = channel.onClose?.(revoke)
    let opened = false
    const requireSignIn = () => {
      if (!isAdmitted() || (!secondary && !readSignIn())) {
        throw new Error(WINDOW_RESUME_DENIED)
      }
    }
    const open = async (attach: boolean, signIn: boolean, resume?: WindowResumeScope) => {
      let first: Awaited<ReturnType<DesktopWindowSecondarySignIn['signIn']>> | undefined
      try {
        const changesRepresentation = attach || (signIn && !primaryJoin)
        if (
          (changesRepresentation && !representations) ||
          (resume && (attach || signIn)) ||
          (attach && primaryJoin) ||
          (attach && secondary && !signIn)
        ) {
          throw attachmentUnavailable()
        }
        const before = readSignIn()
        if (signIn) {
          if (!secondary || !profile || before?.reconnectEpoch) {
            throw attachmentUnavailable()
          }
          first = await secondary.signIn(cancel.signal)
          readSignIn = cloudProfileWindowSignIn(profile)
        }
        const initial = isAdmitted() ? readSignIn() : null
        if (!initial || (secondary && !signIn && !initial.reconnectEpoch)) {
          throw new Error(WINDOW_RESUME_DENIED)
        }
        if (
          resume &&
          (!matchesDesktopWindowResumeScope(initial, resume) ||
            representations?.permits(initial) === false)
        ) {
          throw new Error(WINDOW_RESUME_DENIED)
        }
        if (
          first &&
          (initial.auth.accessToken !== first.accessToken ||
            initial.accessTokenExpiresAt !== first.expiresAt)
        ) {
          throw attachmentUnavailable()
        }
        const bound = bindSignIn(initial)
        const currentSignIn = () => {
          const current = bound()
          return first && !opened && current?.auth.accessToken !== first.accessToken
            ? null
            : current
        }
        let expectedEpoch = changesRepresentation
          ? await representations?.change('attach', hostKeyId, currentSignIn)
          : (resume?.epoch ?? initial.reconnectEpoch)
        if (changesRepresentation && !expectedEpoch) {
          throw attachmentUnavailable()
        }
        const openedAuthority = createDesktopWindowAuthority({
          source,
          hostKeyId,
          isAdmitted,
          currentSignIn: () =>
            (!representations || representations.permits(initial)) &&
            (!secondary || (first && !opened) || readSignIn()?.reconnectEpoch === expectedEpoch)
              ? currentSignIn()
              : null,
          registration,
          onWithdraw: revoke
        })
        authority = openedAuthority
        stopWatching = representations?.watch(initial, revoke)
        try {
          await openedAuthority.confirm(expectedEpoch)
        } catch (error) {
          if (
            resume &&
            error instanceof Error &&
            error.cause instanceof BotWindowRepresentationChangedError
          ) {
            throw new Error(WINDOW_RESUME_DENIED)
          }
          throw error
        }
        const window = bindDesktopOwnerWindowLease(
          runtime,
          requirePeer,
          openedAuthority.currentLease,
          openedAuthority.currentLease()
        )
        activeWindow = window
        const enrolledRoutes = getActivePreviewBotEnrollment()?.enrolledRoutes
        if (enrolledRoutes) {
          const profileDirectory = runtime.requireStore().getProfileStorageDirectory?.()
          if (!profileDirectory) {
            throw attachmentUnavailable()
          }
          window.bindPeople(
            openAttachedPeopleWindow({
              runtime,
              profileDirectory,
              enrolledRoutes,
              registration,
              currentAccess: openedAuthority.currentAccess,
              primaryJoin
            })
          )
        }
        if (first && secondary) {
          cancel.signal.throwIfAborted()
          expectedEpoch = openedAuthority.currentAccess()?.epoch
          if (!expectedEpoch) {
            throw attachmentUnavailable()
          }
          secondary.changeReconnect(initial, expectedEpoch)
        }
        opened = true
        first?.respond({ status: 'connected' })
        return window
      } catch (error) {
        first?.respond(
          cancel.signal.aborted
            ? { status: 'cancelled' }
            : { status: 'failed', error: attachmentUnavailable().message }
        )
        if (!(error instanceof Error) || error.message !== WINDOW_RESUME_DENIED) {
          revoke()
        }
        throw error
      }
    }
    const handshake = attachmentHandshake(
      source,
      requireSignIn,
      open,
      representations
        ? async () => {
            const initial = isAdmitted() ? readSignIn() : null
            if (!initial) {
              throw attachmentUnavailable()
            }
            if (primaryJoin && secondary) {
              representations.withdraw(initial)
              await secondary.signOutPrimary(initial)
              return
            }
            secondary?.changeReconnect(initial)
            await representations.change('detach', hostKeyId, bindSignIn(initial))
          }
        : undefined,
      secondary ? () => !readSignIn()?.reconnectEpoch : undefined
    )
    return {
      ...handshake,
      resumeScope: () => (opened ? authority?.resumeScope() : undefined),
      leaseExpiresAt: () => {
        if (!opened || !authority) {
          throw attachmentUnavailable()
        }
        const lease = authority.currentLease()
        if (!lease) {
          revoke()
          throw attachmentUnavailable()
        }
        return lease.expiresAt
      },
      renew: async () => {
        if (!opened || !authority) {
          throw attachmentUnavailable()
        }
        try {
          await authority.confirm()
        } catch (error) {
          if (!authority.currentLease()) {
            revoke()
          }
          throw error
        }
      },
      revoke
    }
  } catch (error) {
    channel.close()
    throw error
  }
}
