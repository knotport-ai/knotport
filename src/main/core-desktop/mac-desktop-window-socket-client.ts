import type { Socket } from 'node:net'
import { JsonlRpcPeer } from '../jsonl-rpc/peer'
import {
  attachmentUnavailable,
  bindPeer,
  type MacDesktopClientChannel,
  type MacDesktopPeerChannel
} from './mac-desktop-attachment-client'
import type { AttachedDesktopOwner } from './desktop-owner-window'
import {
  macDesktopConnectedPeer,
  type MacDesktopReleaseIdentity
} from './mac-desktop-connected-peer'
import {
  WindowLeaseExpiry,
  WindowOwnerProof,
  type WindowResumeScope,
  WINDOW_SIGN_IN_TIMEOUT_MS,
  WindowTransportEvent,
  windowWireLimits
} from './mac-desktop-window-wire'

export async function macDesktopWindowSocketClient(
  socket: Socket,
  release: MacDesktopReleaseIdentity,
  verifier: MacDesktopReleaseIdentity,
  verifyEnrollment?: () => Promise<boolean>
) {
  const connected = await macDesktopConnectedPeer(socket, release, verifier)
  return createWindowSocketClient(socket, {
    ...connected,
    async revalidatePeer() {
      if (verifyEnrollment && !(await verifyEnrollment())) {
        connected.close()
        throw attachmentUnavailable()
      }
      await connected.revalidatePeer?.()
    }
  })
}

type EventSink = Parameters<AttachedDesktopOwner['subscribe']>[0]

export function createWindowSocketClient(
  socket: Socket,
  channel: MacDesktopPeerChannel
): MacDesktopClientChannel {
  const listeners = new Set<EventSink>()
  const closeListeners = new Set<() => void>()
  let requirePeer: (() => void) | undefined
  let expiresAt = 0
  let deadline = 0
  let opened = false
  let pendingEvents = 0
  let renew: Promise<void> | undefined
  let renewalTimer: ReturnType<typeof setTimeout> | undefined
  let scope: WindowResumeScope | undefined
  let closed = false
  const peer = new JsonlRpcPeer(
    socket,
    socket,
    {
      onRecord(raw) {
        const parsed = WindowTransportEvent.safeParse(raw)
        if (!parsed.success || pendingEvents >= windowWireLimits.maxPendingRequests) {
          close()
        } else if (opened) {
          pendingEvents++
          void deliverEvent(parsed.data.event)
            .catch(close)
            .finally(() => pendingEvents--)
        }
      },
      onOversizedEvent: () => close(),
      onClose: () => close()
    },
    windowWireLimits
  )

  async function deliverEvent(raw: unknown): Promise<void> {
    await channel.revalidatePeer?.()
    requireCurrent()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The admitted owner emits events only after the wire discriminator is checked.
    const event = raw as Parameters<EventSink>[0]
    for (const emit of listeners) {
      emit(event)
    }
  }

  function close(): void {
    if (closed) {
      return
    }
    closed = true
    clearTimeout(renewalTimer)
    listeners.clear()
    peer.close(attachmentUnavailable())
    channel.close()
    for (const listener of closeListeners) {
      listener()
    }
    closeListeners.clear()
  }

  const assertPeer = () => {
    if (!requirePeer || peer.closed) {
      throw attachmentUnavailable()
    }
    requirePeer()
  }

  function requireCurrent(): void {
    assertPeer()
    if (expiresAt <= Date.now() || deadline <= performance.now()) {
      close()
      throw attachmentUnavailable()
    }
  }

  const updateExpiry = (raw: unknown, wallStart: number, monoStart: number) => {
    assertPeer()
    const response = WindowLeaseExpiry.parse(raw)
    scope ??= response.resume
    expiresAt = Math.min(response.expiresAt, wallStart + 15_000)
    deadline = monoStart + expiresAt - wallStart
    requireCurrent()
    clearTimeout(renewalTimer)
    // Leave time to prove the current sign-in again before the short window grant expires.
    const remaining = Math.min(expiresAt - Date.now(), deadline - performance.now())
    renewalTimer = setTimeout(
      () => {
        void renewLease().catch(close)
      },
      Math.max(1_000, Math.floor(remaining / 2))
    )
    renewalTimer.unref?.()
  }

  async function request(
    command: string,
    params?: Record<string, unknown>,
    options?: { timeoutMs: number }
  ) {
    await channel.revalidatePeer?.()
    assertPeer()
    const reply = await peer.request(command, params, options)
    await channel.revalidatePeer?.()
    assertPeer()
    return reply
  }

  async function renewLease(): Promise<void> {
    requireCurrent()
    if (!renew) {
      const wallStart = Date.now()
      const monoStart = performance.now()
      renew = request('renew')
        .then((raw) => updateExpiry(raw, wallStart, monoStart))
        .catch((error: unknown) => {
          close()
          throw error
        })
        .finally(() => {
          renew = undefined
        })
    }
    return renew
  }

  const read = async <T>(type: 'read' | 'call', params: Record<string, unknown>): Promise<T> => {
    requireCurrent()
    if (expiresAt - Date.now() < 4_000 || renew) {
      await renewLease()
    }
    requireCurrent()
    const result = await request(type, params)
    requireCurrent()
    // The authenticated owner implements this RPC port with the matching result type.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Each call uses the result type of the selected method on the pinned owner.
    return result as T
  }

  return {
    ...channel,
    verifyPeer(requirement) {
      const binding = channel.verifyPeer(requirement)
      if (binding) {
        requirePeer ??= bindPeer(channel, requirement.codeRequirement)
      }
      return binding
    },
    close,
    onClose(listener) {
      if (closed) {
        listener()
      } else {
        closeListeners.add(listener)
      }
      return () => closeListeners.delete(listener)
    },
    resumeScope: () => scope,
    async proveOwner(nonce) {
      assertPeer()
      const proof = await request('prove', { nonce })
      assertPeer()
      return WindowOwnerProof.parse(proof)
    },
    async detachSignIn(source) {
      assertPeer()
      const result = await request('detachSignIn', { source })
      assertPeer()
      if (result !== true) {
        throw attachmentUnavailable()
      }
    },
    async needsSignIn(source) {
      assertPeer()
      const answer = await request('needsSignIn', { source })
      assertPeer()
      if (typeof answer !== 'boolean') {
        throw attachmentUnavailable()
      }
      return answer
    },
    async openWindow(source, attach = false, signIn = false, resume) {
      assertPeer()
      const wallStart = Date.now()
      const monoStart = performance.now()
      updateExpiry(
        await request(
          'open',
          {
            source,
            ...(attach && { attach: true }),
            ...(signIn && { signIn: true }),
            ...(resume && { resume })
          },
          signIn ? { timeoutMs: WINDOW_SIGN_IN_TIMEOUT_MS } : undefined
        ),
        signIn ? Date.now() : wallStart,
        signIn ? performance.now() : monoStart
      )
      opened = true
      return {
        requireCurrent,
        close,
        readStartupPreferences: () => read('read', { page: 'startup' }),
        readWorkspaceCatalog: () => read('read', { page: 'workspaces' }),
        readHomeSession: () => read('read', { page: 'home' }),
        readRuntimeStatus: () => read('read', { page: 'runtime' }),
        call: (method, params) => read('call', { method, params }),
        response(id, result) {
          requireCurrent()
          return { id, ok: true, result, _meta: { runtimeId: source.runtimeId } }
        },
        subscribe(emit) {
          requireCurrent()
          listeners.add(emit)
          return () => listeners.delete(emit)
        }
      }
    }
  }
}
