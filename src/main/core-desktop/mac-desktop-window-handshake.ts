import type { ExpectedRuntimeSource } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { LOCAL_RUNTIME_OWNER_NONCE } from '../../shared/rpc-contract/desktop-host-params'
import { getDesktopOwnerCommandSigner } from '../security/owner-command-signer'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { bindDesktopOwnerWindowLease, type AttachedDesktopOwner } from './desktop-owner-window'
import type { WindowResumeScope } from './mac-desktop-window-wire'
import {
  attachmentUnavailable,
  bindPeer,
  type MacDesktopClientChannel,
  type MacDesktopPeerChannel,
  type MacDesktopWindowLease
} from './mac-desktop-attachment-client'

export function attachmentHandshake(
  { sourceId, runtimeId }: ExpectedRuntimeSource,
  requireCurrent: () => void,
  openWindow: (
    attach: boolean,
    signIn: boolean,
    resume?: WindowResumeScope
  ) => Promise<AttachedDesktopOwner>,
  detach?: () => Promise<void>,
  needsSignIn?: () => boolean
): Pick<MacDesktopClientChannel, 'proveOwner' | 'openWindow' | 'detachSignIn' | 'needsSignIn'> {
  let state: 'verified-peer' | 'proved-owner' | 'consumed' = 'verified-peer'
  const requireProved = (expected: ExpectedRuntimeSource) => {
    requireCurrent()
    if (
      state !== 'proved-owner' ||
      expected.sourceId !== sourceId ||
      expected.runtimeId !== runtimeId
    ) {
      throw attachmentUnavailable()
    }
  }
  const consume = (expected: ExpectedRuntimeSource) => {
    requireProved(expected)
    state = 'consumed'
  }
  return {
    async proveOwner(nonce) {
      requireCurrent()
      if (state !== 'verified-peer' || !LOCAL_RUNTIME_OWNER_NONCE.test(nonce)) {
        throw attachmentUnavailable()
      }
      const proof = getDesktopOwnerCommandSigner().proveLocalRuntimeOwner(nonce, {
        sourceId,
        runtimeId
      })
      if (!proof) {
        throw attachmentUnavailable()
      }
      state = 'proved-owner'
      return proof
    },
    async openWindow(expected, attach = false, signIn = false, resume) {
      consume(expected)
      return openWindow(attach, signIn, resume === 'initial' ? undefined : resume)
    },
    ...(needsSignIn
      ? {
          async needsSignIn(expected: ExpectedRuntimeSource) {
            requireProved(expected)
            return needsSignIn()
          }
        }
      : {}),
    ...(detach
      ? {
          async detachSignIn(expected: ExpectedRuntimeSource) {
            consume(expected)
            await detach()
          }
        }
      : {})
  }
}

/** The owner calls this for each dedicated native channel using its existing enrolled account lease. */
export function acceptMacDesktopAttachment(
  channel: MacDesktopPeerChannel,
  clientCodeRequirement: string,
  runtime: KnotportRuntimeService,
  currentLease: () => MacDesktopWindowLease | null
): Pick<MacDesktopClientChannel, 'proveOwner' | 'openWindow'> {
  try {
    const requirePeer = bindPeer(channel, clientCodeRequirement)
    requirePeer()
    const initial = currentLease()
    if (!initial) {
      throw attachmentUnavailable()
    }
    const connection = bindDesktopOwnerWindowLease(runtime, requirePeer, currentLease, initial)
    return attachmentHandshake(
      initial,
      () => connection.requireCurrent(),
      async () => connection
    )
  } catch (error) {
    channel.close()
    throw error
  }
}
