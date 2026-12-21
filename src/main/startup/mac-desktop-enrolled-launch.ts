import { lstat } from 'node:fs/promises'
import { createConnection, type Socket } from 'node:net'
import { dirname, isAbsolute } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app } from 'electron'
import {
  macDesktopReleaseRequirement,
  MacDesktopReleaseIdentity
} from '../core-desktop/mac-desktop-connected-peer'
import {
  attachmentUnavailable,
  detachMacDesktopSignIn,
  type MacDesktopClientChannel
} from '../core-desktop/mac-desktop-attachment-client'
import { macDesktopWindowSocketClient } from '../core-desktop/mac-desktop-window-socket-client'
import { stageDesktopProcessAttachment } from './desktop-process-launch'
import { readPackagedPreviewMetadata } from './profile-startup/packaged-preview-identity'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'
import { unixSocketPathFits } from '../../shared/network/unix-socket-path-limit'

export type EnrolledMacDesktopLaunch = Readonly<{
  release: MacDesktopReleaseIdentity
  verifier: MacDesktopReleaseIdentity
  endpoint: string
  hostKeyId: string
  sourceId: string
}>

async function dial(endpoint: string, uid: number, signal: AbortSignal): Promise<Socket | null> {
  try {
    const [directory, entry] = await Promise.all([lstat(dirname(endpoint)), lstat(endpoint)])
    if (
      !directory.isDirectory() ||
      directory.uid !== uid ||
      (directory.mode & 0o077) !== 0 ||
      !entry.isSocket() ||
      entry.uid !== uid ||
      (entry.mode & 0o077) !== 0
    ) {
      throw attachmentUnavailable()
    }
    return await new Promise<Socket>((resolve, reject) => {
      signal.throwIfAborted()
      const socket = createConnection({ path: endpoint })
      const abort = () => socket.destroy(attachmentUnavailable())
      const finish = () => signal.removeEventListener('abort', abort)
      signal.addEventListener('abort', abort, { once: true })
      const fail = (error: Error) => {
        finish()
        reject(error)
      }
      socket.once('error', fail)
      socket.once('connect', () => {
        finish()
        socket.removeListener('error', fail)
        resolve(socket)
      })
    })
  } catch (error) {
    if (['ENOENT', 'ECONNREFUSED'].includes(errnoCodeOrUnknown(error))) {
      return null
    }
    throw error
  }
}

/** Called by a fixed-entry launcher after independent enrollment and before loading desktop main. */
export async function stageEnrolledMacDesktopWindow(options: {
  currentEnrollment: () => EnrolledMacDesktopLaunch | null
  confirmSignIn?: () => Promise<boolean>
  primaryJoin?: true
  verifyEnrollment?: () => Promise<boolean>
  onWithdrawal?: (listener: () => void) => () => void
  /** Starts only the authenticated original entry. The owner must claim its per-user lock first. */
  startOriginal: (enrollment: EnrolledMacDesktopLaunch, signal: AbortSignal) => Promise<void>
}): Promise<void> {
  const enrolled = options.currentEnrollment()
  const uid = process.getuid?.()
  const identity = MacDesktopReleaseIdentity.safeParse(enrolled?.release)
  const verifierIdentity = MacDesktopReleaseIdentity.safeParse(enrolled?.verifier)
  if (
    process.platform !== 'darwin' ||
    !app.isPackaged ||
    !readPackagedPreviewMetadata(app.getAppPath()).macFixedEntry ||
    uid === undefined ||
    uid === 0 ||
    process.geteuid?.() !== uid ||
    !enrolled ||
    !identity.success ||
    !verifierIdentity.success ||
    !isAbsolute(enrolled.endpoint) ||
    !unixSocketPathFits(enrolled.endpoint, 'darwin')
  ) {
    return stageDesktopProcessAttachment(null, () => Promise.reject(attachmentUnavailable()))
  }
  const { endpoint, hostKeyId, sourceId } = enrolled
  const release = Object.freeze(identity.data)
  const verifier = Object.freeze(verifierIdentity.data)
  const codeRequirement = macDesktopReleaseRequirement(release)
  const verifierRequirement = macDesktopReleaseRequirement(verifier)
  const stillEnrolled = () =>
    options.currentEnrollment() === enrolled &&
    enrolled.endpoint === endpoint &&
    enrolled.hostKeyId === hostKeyId &&
    enrolled.sourceId === sourceId &&
    macDesktopReleaseRequirement(enrolled.release) === codeRequirement &&
    macDesktopReleaseRequirement(enrolled.verifier) === verifierRequirement
  const owner = { codeRequirement, hostKeyId, sourceId }
  const connect = async (
    startMissing: boolean,
    stopped?: AbortSignal
  ): Promise<MacDesktopClientChannel> => {
    const deadline = AbortSignal.timeout(15_000)
    const signal = stopped ? AbortSignal.any([stopped, deadline]) : deadline
    const active = () => !signal.aborted && stillEnrolled()
    let started = false
    while (active()) {
      const socket = await dial(endpoint, uid, signal)
      if (socket) {
        if (!active()) {
          socket.destroy()
          throw attachmentUnavailable()
        }
        const connection = await macDesktopWindowSocketClient(
          socket,
          release,
          verifier,
          options.verifyEnrollment
        )
        if (!active()) {
          connection.close()
          throw attachmentUnavailable()
        }
        const unwatch = options.onWithdrawal?.(connection.close)
        if (unwatch) {
          connection.onClose?.(unwatch)
        }
        return {
          ...connection,
          verifyPeer(requirement) {
            return stillEnrolled() ? connection.verifyPeer(requirement) : null
          }
        }
      }
      if (!startMissing) {
        break
      }
      if (!started) {
        if (!active()) {
          break
        }
        await options.startOriginal(enrolled, signal)
        started = true
      }
      await delay(100, undefined, { signal })
    }
    throw attachmentUnavailable()
  }
  return stageDesktopProcessAttachment(
    owner,
    () => connect(true),
    false,
    options.confirmSignIn,
    options.confirmSignIn ? () => detachMacDesktopSignIn(owner, () => connect(false)) : undefined,
    options.primaryJoin,
    { reconnect: (signal) => connect(false, signal), stillEnrolled }
  )
}
