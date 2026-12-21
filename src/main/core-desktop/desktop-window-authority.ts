import { createHash, randomUUID } from 'node:crypto'
import type { AccountId } from '../../shared/conversations/people'
import type { ExpectedRuntimeSource } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import type { SyncAuth } from '../people/people-sync-client'
import {
  readCloudSession,
  takeCloudSessionTicket
} from '../knotport-profiles/cloud-session/profile-cloud-session-owner'
import { readConfirmedDesktopSession } from '../knotport-profiles/cloud-session/profile-cloud-session-exchange'
import type { DesktopOwnerWindowLease } from './desktop-owner-window'
import type { WindowResumeScope } from './mac-desktop-window-wire'

const CONFIRMATION_LIFETIME = 15_000

/** The owner retains this credential and changes binding on every local sign-in transition. */
export type VerifiedDesktopWindowSignIn = Readonly<{
  binding: object
  accountId: AccountId
  deviceId: string
  appSignInId: string
  auth: Readonly<SyncAuth>
  accessTokenExpiresAt: number
  reconnectEpoch?: string
}>

export type ConfirmedDesktopWindowAccess = VerifiedDesktopWindowSignIn &
  Readonly<{ hostKeyId: string; epoch: string }>

function desktopWindowSignInScope(signIn: VerifiedDesktopWindowSignIn): string {
  return createHash('sha256')
    .update(JSON.stringify([signIn.accountId, signIn.deviceId, signIn.appSignInId]))
    .digest('base64url')
}

export function matchesDesktopWindowResumeScope(
  signIn: VerifiedDesktopWindowSignIn,
  resume: WindowResumeScope
): boolean {
  return (
    desktopWindowSignInScope(signIn) === resume.signIn &&
    (signIn.reconnectEpoch === undefined || signIn.reconnectEpoch === resume.epoch)
  )
}

export type DesktopWindowProfileSession = {
  userDataPath: string
  profileId: string
  baseUrl: string
  currentLink: () => { userId: string; cloudProfileId: string } | null
  reconnectHostKeyId?: string
  botWindowAdmission?: string
  primaryJoin?: true
  acceptsSignIn?: (
    identity: Pick<VerifiedDesktopWindowSignIn, 'accountId' | 'deviceId' | 'appSignInId'>
  ) => boolean
}

export function cloudProfileWindowSignIn({
  userDataPath,
  profileId,
  baseUrl,
  currentLink,
  reconnectHostKeyId,
  botWindowAdmission,
  primaryJoin,
  acceptsSignIn
}: DesktopWindowProfileSession): () => VerifiedDesktopWindowSignIn | null {
  const binding = {}
  const { generation } = takeCloudSessionTicket(profileId, userDataPath)
  let retired = false
  return () => {
    if (retired || takeCloudSessionTicket(profileId, userDataPath).generation !== generation) {
      return null
    }
    const link = currentLink()
    // Another desktop process can rotate or remove this sealed session independently.
    const result = readCloudSession(profileId, userDataPath, { diskOnly: true })
    if (result.status === 'found' && result.persistence === 'encrypted' && link) {
      const { session } = result
      const confirmed = readConfirmedDesktopSession(session.confirmedSession, link.userId)
      if (
        confirmed &&
        (!primaryJoin || Boolean(botWindowAdmission)) &&
        (!botWindowAdmission || session.botWindowAdmission === botWindowAdmission) &&
        (!acceptsSignIn || acceptsSignIn(confirmed)) &&
        session.identity?.userId === link.userId &&
        session.identity.cloudProfileId === link.cloudProfileId &&
        session.expiresAt > Date.now()
      ) {
        const reconnect = session.botWindowRepresentation
        return {
          ...confirmed,
          binding,
          auth: { baseUrl, accessToken: session.accessToken },
          accessTokenExpiresAt: session.expiresAt,
          reconnectEpoch:
            reconnectHostKeyId &&
            reconnect?.hostKeyId === reconnectHostKeyId &&
            reconnect.appSignInId === confirmed.appSignInId &&
            typeof reconnect.epoch === 'string' &&
            /^[1-9][0-9]{0,19}$/.test(reconnect.epoch)
              ? reconnect.epoch
              : undefined
        }
      }
    }
    retired = true
    return null
  }
}

function unavailable(cause?: unknown): Error {
  return new Error('The Bot window sign-in authorization is unavailable', { cause })
}

export function createDesktopWindowAuthority(options: {
  source: ExpectedRuntimeSource
  hostKeyId: string
  isAdmitted: () => boolean
  currentSignIn: () => VerifiedDesktopWindowSignIn | null
  registration: Pick<BotHostRegistration, 'confirmWindowRepresentation'>
  onWithdraw?: () => void
  clock?: { now(): number; monotonic(): number }
}) {
  const { source, hostKeyId, currentSignIn, isAdmitted, registration } = options
  const clock = options.clock ?? { now: Date.now, monotonic: () => performance.now() }
  const initial = isAdmitted() ? currentSignIn() : null
  if (!initial?.binding || !initial.accountId || !initial.deviceId || !initial.appSignInId) {
    throw unavailable()
  }
  const { binding, accountId, deviceId, appSignInId } = initial
  const baseUrl = initial.auth.baseUrl
  const grantId = randomUUID()
  let retired = false
  let checking = false
  let confirmation: { epoch: string; expiresAt: number; deadline: number } | null = null

  let expiryTimer: ReturnType<typeof setTimeout> | undefined
  const revoke = () => {
    const wasConfirmed = confirmation !== null
    retired = true
    confirmation = null
    clearTimeout(expiryTimer)
    if (wasConfirmed) {
      options.onWithdraw?.()
    }
  }

  function readSignIn(): VerifiedDesktopWindowSignIn | null {
    if (!retired) {
      try {
        const current = isAdmitted() && currentSignIn()
        if (
          current &&
          current.binding === binding &&
          current.accountId === accountId &&
          current.deviceId === deviceId &&
          current.appSignInId === appSignInId &&
          current.auth.baseUrl === baseUrl &&
          current.auth.accessToken &&
          Number.isFinite(current.accessTokenExpiresAt) &&
          current.accessTokenExpiresAt > clock.now() &&
          (!confirmation ||
            (confirmation.expiresAt > clock.now() && confirmation.deadline > clock.monotonic()))
        ) {
          return current
        }
      } catch {
        // An unavailable authority cannot keep a live window grant.
      }
    }
    revoke()
    return null
  }

  return {
    currentLease(): DesktopOwnerWindowLease | null {
      const signIn = readSignIn()
      return confirmation && signIn
        ? {
            ...source,
            accountId,
            grantId,
            expiresAt: Math.min(confirmation.expiresAt, signIn.accessTokenExpiresAt)
          }
        : null
    },
    currentAccess(): ConfirmedDesktopWindowAccess | null {
      const signIn = readSignIn()
      return confirmation && signIn ? { ...signIn, hostKeyId, epoch: confirmation.epoch } : null
    },
    resumeScope(): WindowResumeScope | undefined {
      const signIn = readSignIn()
      return confirmation && signIn
        ? { signIn: desktopWindowSignInScope(signIn), epoch: confirmation.epoch }
        : undefined
    },
    async confirm(expectedEpoch?: string): Promise<void> {
      if (checking) {
        throw new Error('This Bot window is already checking its authorization')
      }
      const signIn = readSignIn()
      if (!signIn) {
        throw unavailable()
      }
      const auth: SyncAuth = { baseUrl, accessToken: signIn.auth.accessToken }
      const accessTokenExpiresAt = signIn.accessTokenExpiresAt
      const startedAt = clock.now()
      const started = clock.monotonic()
      const latestExpiry = Math.min(accessTokenExpiresAt, startedAt + CONFIRMATION_LIFETIME)
      const latestDeadline = started + (latestExpiry - startedAt)
      const isCurrent = () => {
        const current = readSignIn()
        return (
          current !== null &&
          current.auth.accessToken === auth.accessToken &&
          current.accessTokenExpiresAt === accessTokenExpiresAt &&
          latestExpiry > clock.now() &&
          latestDeadline > clock.monotonic()
        )
      }
      checking = true
      try {
        const reply = await registration.confirmWindowRepresentation(
          auth,
          {
            accountId,
            deviceId,
            appSignInId,
            hostKeyId,
            epoch: confirmation?.epoch ?? expectedEpoch
          },
          isCurrent
        )
        const expiresAt = Math.min(reply.expiresAt, latestExpiry)
        const deadline = started + (expiresAt - startedAt)
        if (
          !isCurrent() ||
          (expectedEpoch !== undefined && reply.epoch !== expectedEpoch) ||
          !Number.isFinite(expiresAt) ||
          expiresAt <= clock.now() ||
          deadline <= clock.monotonic()
        ) {
          throw unavailable()
        }
        confirmation = { epoch: reply.epoch, expiresAt, deadline }
        if (options.onWithdraw) {
          clearTimeout(expiryTimer)
          expiryTimer = setTimeout(
            revoke,
            Math.max(0, Math.min(expiresAt - clock.now(), deadline - clock.monotonic()))
          )
          expiryTimer.unref?.()
        }
      } catch (error) {
        revoke()
        throw unavailable(error)
      } finally {
        checking = false
      }
    },
    revoke
  }
}
