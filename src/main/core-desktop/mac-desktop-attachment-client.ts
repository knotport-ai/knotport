import { randomBytes } from 'node:crypto'
import type { ExpectedRuntimeSource } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import {
  verifyLocalRuntimeOwnerProof,
  type LocalRuntimeOwnerProof
} from '../security/local-runtime-owner-proof'
import type { AttachedDesktopOwner, DesktopOwnerWindowLease } from './desktop-owner-window'
import { JsonlRpcResponseError } from '../jsonl-rpc/peer-reply'
import { WINDOW_RESUME_DENIED, type WindowResumeScope } from './mac-desktop-window-wire'

type MacDesktopPeerRequirement = Readonly<{ uid: number; codeRequirement: string }>

/** Verify live code and UID on this descriptor. A replacement must have a different binding. */
export type MacDesktopPeerChannel = {
  verifyPeer(requirement: MacDesktopPeerRequirement): object | null
  revalidatePeer?(): Promise<void>
  /** Idempotently close this descriptor without reconnecting. */
  close(): void
  onClose?(listener: () => void): () => void
}

export type MacDesktopClientChannel = MacDesktopPeerChannel & {
  proveOwner(nonce: string): Promise<LocalRuntimeOwnerProof | null>
  openWindow(
    source: ExpectedRuntimeSource,
    attach?: boolean,
    signIn?: boolean,
    resume?: WindowResumeScope | 'initial'
  ): Promise<AttachedDesktopOwner>
  resumeScope?(): WindowResumeScope | undefined
  needsSignIn?(source: ExpectedRuntimeSource): Promise<boolean>
  detachSignIn?(source: ExpectedRuntimeSource): Promise<void>
}

/** Issued by trusted installation discovery, outside the candidate owner's metadata directory. */
export type MacDesktopOwnerEnrollment = Readonly<{
  codeRequirement: string
  hostKeyId: string
  sourceId: string
}>

export type MacDesktopWindowLease = DesktopOwnerWindowLease

export function attachmentUnavailable(): Error {
  return new Error('An enrolled and authenticated original desktop connection is required.')
}

export function bindPeer(channel: MacDesktopPeerChannel, codeRequirement: string) {
  const uid = process.platform === 'darwin' ? process.getuid?.() : undefined
  const requirement =
    uid !== undefined && uid === process.geteuid?.() && codeRequirement.trim()
      ? { uid, codeRequirement }
      : null
  let peer: object | null = null
  let retired = false
  return () => {
    if (!retired) {
      try {
        const verified = requirement && channel.verifyPeer(requirement)
        if (verified && (!peer || verified === peer)) {
          peer = verified
          return
        }
      } catch {
        // A failed native lookup invalidates the connected peer.
      }
      retired = true
      channel.close()
    }
    throw attachmentUnavailable()
  }
}

async function authenticateDesktopOwner(
  enrollment: MacDesktopOwnerEnrollment | null,
  connect: () => Promise<MacDesktopClientChannel>
) {
  if (
    process.platform !== 'darwin' ||
    !enrollment?.sourceId ||
    !enrollment.codeRequirement.trim() ||
    !/^[A-Za-z0-9_-]{43}$/.test(enrollment.hostKeyId)
  ) {
    throw attachmentUnavailable()
  }
  const { codeRequirement, hostKeyId, sourceId } = enrollment
  const channel = await connect()
  const requirePeer = bindPeer(channel, codeRequirement)
  try {
    requirePeer()
    const nonce = randomBytes(32).toString('hex')
    const proof = await channel.proveOwner(nonce)
    requirePeer()
    if (
      !proof?.runtimeId ||
      proof.sourceId !== sourceId ||
      !verifyLocalRuntimeOwnerProof(nonce, hostKeyId, proof.runtimeId, proof)
    ) {
      throw attachmentUnavailable()
    }
    return { channel, requirePeer, source: { sourceId, runtimeId: proof.runtimeId } }
  } catch (error) {
    channel.close()
    throw error
  }
}

export async function detachMacDesktopSignIn(
  enrollment: MacDesktopOwnerEnrollment | null,
  connect: () => Promise<MacDesktopClientChannel>
): Promise<void> {
  const { channel, requirePeer, source } = await authenticateDesktopOwner(enrollment, connect)
  try {
    requirePeer()
    if (!channel.detachSignIn) {
      throw attachmentUnavailable()
    }
    await channel.detachSignIn(source)
    requirePeer()
  } finally {
    channel.close()
  }
}

export async function connectMacDesktopAttachment(
  enrollment: MacDesktopOwnerEnrollment | null,
  connect: () => Promise<MacDesktopClientChannel>,
  attach = false,
  confirmSignIn?: () => Promise<boolean>,
  primaryJoin = false
): Promise<AttachedDesktopOwner> {
  return (await openMacDesktopAttachment(enrollment, connect, attach, confirmSignIn, primaryJoin))
    .owner
}

export async function openMacDesktopAttachment(
  enrollment: MacDesktopOwnerEnrollment | null,
  connect: () => Promise<MacDesktopClientChannel>,
  attach: boolean,
  confirmSignIn: (() => Promise<boolean>) | undefined,
  primaryJoin: boolean,
  resume?: WindowResumeScope | 'initial',
  runtimeId?: string
): Promise<{
  owner: AttachedDesktopOwner
  channel: MacDesktopClientChannel
  source: ExpectedRuntimeSource
}> {
  const { channel, requirePeer, source } = await authenticateDesktopOwner(enrollment, connect)
  let owner: AttachedDesktopOwner | undefined
  let closed = false
  const close = () => {
    if (!closed) {
      closed = true
      try {
        owner?.close?.()
      } finally {
        channel.close()
      }
    }
  }
  try {
    requirePeer()
    if (runtimeId !== undefined && source.runtimeId !== runtimeId) {
      throw new JsonlRpcResponseError('prove', WINDOW_RESUME_DENIED)
    }
    let signIn = false
    if (confirmSignIn) {
      if (!channel.needsSignIn) {
        throw attachmentUnavailable()
      }
      if (await channel.needsSignIn(source)) {
        requirePeer()
        if (!(await confirmSignIn())) {
          throw new Error('Knotport sign-in was cancelled.')
        }
        signIn = true
      }
    }
    requirePeer()
    const opened = await channel.openWindow(
      source,
      attach || (signIn && !primaryJoin),
      signIn,
      resume
    )
    owner = opened
    const scope = channel.resumeScope?.()
    if (
      resume &&
      resume !== 'initial' &&
      (scope?.signIn !== resume.signIn || scope.epoch !== resume.epoch)
    ) {
      throw new JsonlRpcResponseError('open', WINDOW_RESUME_DENIED)
    }
    const requireCurrent = () => {
      if (closed) {
        throw attachmentUnavailable()
      }
      try {
        requirePeer()
        opened.requireCurrent()
      } catch (error) {
        close()
        throw error
      }
    }
    const read = async <T>(run: () => Promise<T>): Promise<T> => {
      requireCurrent()
      try {
        return await run()
      } finally {
        requireCurrent()
      }
    }
    requireCurrent()
    return {
      channel,
      source,
      owner: {
        requireCurrent,
        close,
        readStartupPreferences: () => read(() => opened.readStartupPreferences()),
        readWorkspaceCatalog: () => read(() => opened.readWorkspaceCatalog()),
        readHomeSession: () => read(() => opened.readHomeSession()),
        readRuntimeStatus: () => read(() => opened.readRuntimeStatus()),
        call: (method, params) => read(() => opened.call(method, params)),
        response: (id, result) => {
          requireCurrent()
          return opened.response(id, result)
        },
        subscribe: (emit) => {
          requireCurrent()
          return opened.subscribe((event) => {
            try {
              requireCurrent()
            } catch {
              return
            }
            emit(event)
          })
        }
      }
    }
  } catch (error) {
    close()
    throw error
  }
}
