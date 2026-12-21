import type { Socket } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import type { z } from 'zod'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { JsonlRpcPeer, type JsonlRpcRecord } from '../jsonl-rpc/peer'
import { ownsKnotportdProfileDirectory } from '../knotportd/instance-lock/knotportd-instance-lock-hold'
import { macLocalRuntimeOwnerDirectory } from '../startup/profile-startup/desktop-profile-instance-lock'
import { readPackagedPreviewMetadata } from '../startup/profile-startup/packaged-preview-identity'
import {
  acceptConfirmedMacDesktopAttachment,
  type MacDesktopPeerChannel
} from './mac-desktop-attachment'
import { attachmentUnavailable, bindPeer } from './mac-desktop-attachment-client'
import {
  macDesktopConnectedPeer,
  macDesktopReleaseRequirement,
  type MacDesktopReleaseIdentity
} from './mac-desktop-connected-peer'
import type { AttachedDesktopOwner } from './desktop-owner-window'
import {
  WINDOW_RESUME_DENIED,
  WindowRequest as WindowRequestSchema,
  windowWireLimits
} from './mac-desktop-window-wire'

type OwnerAdmission = Parameters<typeof acceptConfirmedMacDesktopAttachment>[0]
type OwnerSocketOptions = Pick<
  OwnerAdmission,
  'runtime' | 'currentEnrollment' | 'registration' | 'representations' | 'secondary'
> & {
  release: MacDesktopReleaseIdentity
  verifier: MacDesktopReleaseIdentity
  profileSession: NonNullable<OwnerAdmission['profileSession']>
  verifyEnrollment: () => Promise<boolean>
  onWithdrawal: (listener: () => void) => () => void
}

export async function serveEnrolledMacDesktopWindow(
  socket: Socket,
  options: OwnerSocketOptions
): Promise<void> {
  if (process.platform !== 'darwin' || !hasAppEnvironment() || !getAppEnvironment().isPackaged()) {
    socket.destroy()
    return
  }
  if (!readPackagedPreviewMetadata(getAppEnvironment().getAppPath()).macFixedEntry) {
    socket.destroy()
    return
  }
  const lockDirectory = macLocalRuntimeOwnerDirectory(
    join(userInfo().homedir, 'Library', 'Application Support')
  )
  const currentEnrollment = () =>
    ownsKnotportdProfileDirectory(lockDirectory) ? options.currentEnrollment() : null
  if (!currentEnrollment()) {
    socket.destroy()
    return
  }
  const clientCodeRequirement = macDesktopReleaseRequirement(options.release)
  const connected = await macDesktopConnectedPeer(socket, options.release, options.verifier)
  const stop = options.onWithdrawal(connected.close)
  connected.onClose?.(stop)
  const channel: MacDesktopPeerChannel = {
    ...connected,
    async revalidatePeer() {
      if (!(await options.verifyEnrollment())) {
        connected.close()
        throw attachmentUnavailable()
      }
      await connected.revalidatePeer?.()
    }
  }
  serveMacDesktopWindowSocket(socket, channel, clientCodeRequirement, () =>
    acceptConfirmedMacDesktopAttachment({
      ...options,
      currentEnrollment,
      channel,
      clientCodeRequirement
    })
  )
  if (!socket.destroyed) {
    socket.resume()
  }
}

type OwnerHandshake = ReturnType<typeof acceptConfirmedMacDesktopAttachment>
type WindowRequest = z.infer<typeof WindowRequestSchema>

export function serveMacDesktopWindowSocket(
  socket: Socket,
  channel: MacDesktopPeerChannel,
  clientCodeRequirement: string,
  admit: () => OwnerHandshake
): void {
  const requirePeer = bindPeer(channel, clientCodeRequirement)
  try {
    requirePeer()
  } catch {
    channel.close()
    return
  }
  let handshake: OwnerHandshake | undefined
  let window: AttachedDesktopOwner | undefined
  let unsubscribe: (() => void) | undefined
  let closed = false
  let outstanding = 0
  let requestSequence = 0
  let pendingWrites = 0
  let outgoing: Promise<void> = Promise.resolve()
  const peer = new JsonlRpcPeer(
    socket,
    socket,
    {
      onRecord(raw) {
        const parsed = WindowRequestSchema.safeParse(raw)
        if (!parsed.success || outstanding >= windowWireLimits.maxPendingRequests) {
          close()
          return
        }
        const request = parsed.data
        if (request.id !== `knotport-${++requestSequence}`) {
          close()
          return
        }
        outstanding++
        void dispatch(request).finally(() => outstanding--)
      },
      onOversizedEvent: () => close(),
      onClose: () => close()
    },
    windowWireLimits
  )

  function close(): void {
    if (closed) {
      return
    }
    closed = true
    unsubscribe?.()
    window?.close?.()
    handshake?.revoke()
    channel.close()
    peer.close(attachmentUnavailable())
  }

  function write(record: JsonlRpcRecord): Promise<void> {
    if (pendingWrites >= windowWireLimits.maxPendingRequests) {
      close()
      return Promise.reject(attachmentUnavailable())
    }
    pendingWrites++
    const written = outgoing.then(async () => {
      await channel.revalidatePeer?.()
      requirePeer()
      window?.requireCurrent()
      return peer.send(record)
    })
    outgoing = written.catch(close).finally(() => pendingWrites--)
    return written
  }

  const read = {
    startup: (connection: AttachedDesktopOwner) => connection.readStartupPreferences(),
    workspaces: (connection: AttachedDesktopOwner) => connection.readWorkspaceCatalog(),
    home: (connection: AttachedDesktopOwner) => connection.readHomeSession(),
    runtime: (connection: AttachedDesktopOwner) => connection.readRuntimeStatus()
  }

  async function invoke(request: WindowRequest) {
    await channel.revalidatePeer?.()
    requirePeer()
    if (request.type === 'prove' && !handshake) {
      handshake = admit()
      return handshake.proveOwner(request.nonce)
    }
    if (request.type === 'open' && handshake && !window) {
      const opened = await handshake.openWindow(
        request.source,
        request.attach === true,
        request.signIn === true,
        request.resume
      )
      if (closed) {
        opened.close?.()
        throw attachmentUnavailable()
      }
      window = opened
      unsubscribe = window.subscribe((event) => {
        void write({ type: 'windowEvent', event }).catch(close)
      })
      return {
        expiresAt: handshake.leaseExpiresAt(),
        ...(request.resume && { resume: handshake.resumeScope() })
      }
    }
    if (request.type === 'needsSignIn' && handshake?.needsSignIn && !window) {
      return handshake.needsSignIn(request.source)
    }
    if (request.type === 'detachSignIn' && handshake?.detachSignIn && !window) {
      await handshake.detachSignIn(request.source)
      return true
    }
    if (!window || !handshake) {
      throw attachmentUnavailable()
    }
    window.requireCurrent()
    switch (request.type) {
      case 'renew':
        await handshake.renew()
        return { expiresAt: handshake.leaseExpiresAt() }
      case 'read':
        return read[request.page](window)
      case 'call':
        return window.call(request.method, request.params)
      case 'prove':
      case 'open':
      case 'needsSignIn':
      case 'detachSignIn':
        throw attachmentUnavailable()
    }
  }

  async function dispatch(request: WindowRequest): Promise<void> {
    try {
      const data = await invoke(request)
      await write({
        type: 'response',
        id: request.id,
        command: request.type,
        success: true,
        data
      })
    } catch (error) {
      try {
        if (
          error instanceof Error &&
          error.message === WINDOW_RESUME_DENIED &&
          (request.type === 'prove' || request.type === 'open')
        ) {
          await write({
            type: 'response',
            id: request.id,
            command: request.type,
            success: false,
            error: WINDOW_RESUME_DENIED
          })
          close()
          return
        }
        if (!window || (request.type !== 'call' && request.type !== 'read')) {
          close()
          return
        }
        await write({ type: 'response', id: request.id, command: request.type, success: false })
      } catch {
        close()
      }
    }
  }
}
