import { isPrimaryWindow } from './mac-desktop-installation-enrollment'
import { lstat, unlink } from 'node:fs/promises'
import { createConnection, createServer, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { userInfo } from 'node:os'
import { app, shell } from 'electron'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'
import { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import { attachmentUnavailable } from '../core-desktop/mac-desktop-attachment-client'
import { createDesktopWindowRepresentations } from '../core-desktop/desktop-window-representation'
import { desktopWindowSecondarySignIn } from '../core-desktop/desktop-window-secondary-sign-in'
import { serveEnrolledMacDesktopWindow } from '../core-desktop/mac-desktop-window-socket-owner'
import { macDesktopReleaseRequirement } from '../core-desktop/mac-desktop-connected-peer'
import {
  ensureDaemonSocketDirAsync,
  ensureOwnedPrivateDirAsync
} from '../daemon/endpoint/publication/daemon-socket-endpoint-path'
import { ownsKnotportdProfileDirectory } from '../knotportd/instance-lock/knotportd-instance-lock-hold'
import { getKnotportCloudAuthConfig } from '../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { mainSessionFetch } from '../network/main-session-fetch'
import { chatSyncClient } from '../people/chat/chat-sync-client'
import { getRuntimeSourceStamp } from '../runtime/hosts/platform-probe/host-descriptor'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { getDesktopOwnerCommandSigner } from '../security/owner-command-signer'
import { enrolledMacDesktopOwner } from './mac-desktop-owner-admission'
import { enrolledMacDesktopWindowProfile } from './mac-desktop-window-profile'
import { macLocalRuntimeOwnerDirectory } from './profile-startup/desktop-profile-instance-lock'

async function reapDisconnectedSocket(
  path: string,
  uid: number,
  owns: () => boolean
): Promise<void> {
  const stale = await lstat(path).catch((error: unknown) => {
    if (errnoCodeOrUnknown(error) !== 'ENOENT') {
      throw error
    }
    return null
  })
  if (!stale) {
    return
  }
  if (!stale.isSocket() || stale.uid !== uid || (stale.mode & 0o077) !== 0) {
    throw attachmentUnavailable()
  }
  const refused = await new Promise<boolean>((resolve) => {
    const socket = createConnection(path)
    const finish = (vacant: boolean) => {
      clearTimeout(timer)
      socket.destroy()
      resolve(vacant)
    }
    const timer = setTimeout(() => finish(false), 500)
    socket.once('connect', () => finish(false))
    socket.once('error', (error) => finish(errnoCodeOrUnknown(error) === 'ECONNREFUSED'))
  })
  const current = await lstat(path)
  if (!refused || !owns() || current.dev !== stale.dev || current.ino !== stale.ino) {
    throw attachmentUnavailable()
  }
  await unlink(path)
}

async function listenPrivate(
  path: string,
  uid: number,
  owns: () => boolean,
  receive: (socket: Socket) => void
) {
  await ensureDaemonSocketDirAsync(path, uid)
  await ensureOwnedPrivateDirAsync(dirname(path), uid)
  await reapDisconnectedSocket(path, uid, owns)
  if (!owns()) {
    throw attachmentUnavailable()
  }
  const sockets = new Set<Socket>()
  const server = createServer({ pauseOnConnect: true }, (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    socket.once('error', () => socket.destroy())
    try {
      if (owns()) {
        receive(socket)
      } else {
        socket.destroy()
      }
    } catch {
      socket.destroy()
    }
  })
  const close = () => {
    for (const socket of sockets) {
      socket.destroy()
    }
    server.close()
  }
  try {
    const bound = new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      const previous = process.umask(0o077)
      try {
        server.listen(path, resolve)
      } finally {
        process.umask(previous)
      }
    })
    await bound
    const stat = await lstat(path)
    if (!stat.isSocket() || stat.uid !== uid || (stat.mode & 0o077) !== 0 || !owns()) {
      throw attachmentUnavailable()
    }
    server.on('error', close)
    return close
  } catch (error) {
    close()
    throw error
  }
}

export async function publishEnrolledMacDesktopOwner(
  runtime: KnotportRuntimeService
): Promise<void> {
  const enrolled = enrolledMacDesktopOwner()
  if (!enrolled) {
    return
  }
  const { original, uid, windows } = enrolled.policy
  const ownerRoot = macLocalRuntimeOwnerDirectory(
    join(userInfo().homedir, 'Library', 'Application Support')
  )
  const owns = () => ownsKnotportdProfileDirectory(ownerRoot) && enrolled.stillEnrolled()
  const signer = getDesktopOwnerCommandSigner()
  const config = getKnotportCloudAuthConfig({}, true, true)
  if (
    !owns() ||
    !config.configured ||
    signer.canonicalBotHostKeyId() !== original.hostKeyId ||
    getRuntimeSourceStamp(runtime)?.sourceId !== original.sourceId
  ) {
    throw attachmentUnavailable()
  }
  const registration = new BotHostRegistration(chatSyncClient(mainSessionFetch), () => signer)
  const representations = createDesktopWindowRepresentations(registration)
  const authority = {
    hostKeyId: original.hostKeyId,
    sourceId: original.sourceId,
    codeRequirement: macDesktopReleaseRequirement(original.release)
  }
  const closeListeners: (() => void)[] = []
  const close = () => {
    for (const stop of closeListeners.splice(0)) {
      stop()
    }
  }
  try {
    for (const window of windows.filter(isPrimaryWindow)) {
      const { profile, allowsAccount, isCurrent } = await enrolledMacDesktopWindowProfile(
        enrolled.policy,
        window,
        config.config.apiBaseUrl,
        owns
      )
      const secondary = window.secondarySignIn
        ? desktopWindowSecondarySignIn({
            config: config.config,
            profile,
            allowsAccount,
            hostKeyId: original.hostKeyId,
            isCurrent,
            openBrowser: (url) => shell.openExternal(url)
          })
        : undefined
      closeListeners.push(
        await listenPrivate(enrolled.endpoint(window.slot), uid, owns, (socket) => {
          void serveEnrolledMacDesktopWindow(socket, {
            runtime,
            currentEnrollment: () => (owns() ? authority : null),
            registration,
            representations,
            secondary,
            release: window.release,
            verifier: original.verifier,
            profileSession: profile,
            verifyEnrollment: enrolled.verify,
            onWithdrawal: enrolled.onWithdraw
          }).catch(() => socket.destroy())
        })
      )
    }
    app.once('before-quit', close)
  } catch (error) {
    close()
    throw error
  }
}
