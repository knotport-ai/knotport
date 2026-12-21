import { JsonlRpcResponseError } from '../jsonl-rpc/peer-reply'
import type { AttachedDesktopOwner } from './desktop-owner-window'
import {
  attachmentUnavailable,
  openMacDesktopAttachment,
  type MacDesktopClientChannel,
  type MacDesktopOwnerEnrollment
} from './mac-desktop-attachment-client'
import { WINDOW_RESUME_DENIED } from './mac-desktop-window-wire'

export async function connectResumableMacDesktopAttachment(options: {
  enrollment: MacDesktopOwnerEnrollment | null
  connect: () => Promise<MacDesktopClientChannel>
  reconnect: (signal: AbortSignal) => Promise<MacDesktopClientChannel>
  stillEnrolled: () => boolean
  attach: boolean
  confirmSignIn?: () => Promise<boolean>
  primaryJoin: boolean
}): Promise<AttachedDesktopOwner> {
  const { enrollment, connect, attach, confirmSignIn, primaryJoin } = options
  const first = await openMacDesktopAttachment(
    enrollment,
    connect,
    attach,
    confirmSignIn,
    primaryJoin,
    'initial'
  )
  const scope = first.channel.resumeScope?.()
  if (!scope) {
    first.owner.close?.()
    throw attachmentUnavailable()
  }
  const listeners = new Set<Parameters<AttachedDesktopOwner['subscribe']>[0]>()
  let current: typeof first | undefined
  let stopClose: (() => void) | undefined
  let stopEvents: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const stopped = new AbortController()
  let retryMs = 500

  function close(): void {
    clearTimeout(timer)
    stopClose?.()
    stopEvents?.()
    stopped.abort()
    current?.owner.close?.()
    current = undefined
    listeners.clear()
  }

  function scheduleReconnect(): void {
    if (stopped.signal.aborted || !options.stillEnrolled()) {
      close()
      return
    }
    timer = setTimeout(() => void reconnect(), retryMs)
    timer.unref?.()
    retryMs = Math.min(retryMs * 2, 25_000)
  }

  function bind(connection: typeof first): void {
    const { channel, owner } = connection
    stopEvents = owner.subscribe((event) => {
      if (current === connection) {
        for (const listener of listeners) {
          listener(event)
        }
      }
    })
    current = connection
    retryMs = 500
    stopClose = channel.onClose?.(() => {
      stopEvents?.()
      current = undefined
      scheduleReconnect()
    })
  }

  async function reconnect(): Promise<void> {
    if (stopped.signal.aborted || !options.stillEnrolled()) {
      close()
      return
    }
    try {
      const connection = await openMacDesktopAttachment(
        enrollment,
        connectReplacement,
        false,
        undefined,
        primaryJoin,
        scope,
        first.source.runtimeId
      )
      if (stopped.signal.aborted || !options.stillEnrolled()) {
        connection.owner.close?.()
        close()
        return
      }
      try {
        bind(connection)
      } catch (error) {
        connection.owner.close?.()
        throw error
      }
    } catch (error) {
      if (error instanceof JsonlRpcResponseError && error.message === WINDOW_RESUME_DENIED) {
        close()
      } else {
        scheduleReconnect()
      }
    }
  }

  async function connectReplacement(): Promise<MacDesktopClientChannel> {
    const channel = await options.reconnect(stopped.signal)
    if (stopped.signal.aborted || !options.stillEnrolled()) {
      channel.close()
      throw attachmentUnavailable()
    }
    const abort = () => channel.close()
    stopped.signal.addEventListener('abort', abort, { once: true })
    channel.onClose?.(() => stopped.signal.removeEventListener('abort', abort))
    return channel
  }

  const requireOwner = () => {
    if (!current) {
      throw attachmentUnavailable()
    }
    current.owner.requireCurrent()
    return current.owner
  }
  try {
    bind(first)
  } catch (error) {
    first.owner.close?.()
    throw error
  }
  return {
    requireCurrent: () => {
      requireOwner()
    },
    close,
    readStartupPreferences: async () => requireOwner().readStartupPreferences(),
    readWorkspaceCatalog: async () => requireOwner().readWorkspaceCatalog(),
    readHomeSession: async () => requireOwner().readHomeSession(),
    readRuntimeStatus: async () => requireOwner().readRuntimeStatus(),
    call: async (method, params) => requireOwner().call(method, params),
    response: (id, result) => requireOwner().response(id, result),
    subscribe(emit) {
      requireOwner()
      listeners.add(emit)
      return () => {
        listeners.delete(emit)
      }
    }
  }
}
