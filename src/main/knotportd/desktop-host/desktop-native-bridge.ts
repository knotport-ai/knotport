// knotportd asks the Tauri window to run one of the shell's native commands (dialogs, notifications,
// Dock, menus) for Electron-style handlers, and waits for the window's reply.
import { randomUUID } from 'node:crypto'
import type { DesktopIpcHost } from './desktop-ipc-host'

import {
  DESKTOP_NATIVE_REPLY_CHANNEL,
  DESKTOP_NATIVE_REQUEST_CHANNEL
} from '../../../shared/desktop-host/desktop-native-request-channels'

type Pending = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

const pending = new Map<string, Pending>()
let host: DesktopIpcHost | null = null

export function registerDesktopNativeBridge(target: DesktopIpcHost): void {
  host = target
  target.handle(DESKTOP_NATIVE_REPLY_CHANNEL, (_event, reply: unknown) => {
    if (!reply || typeof reply !== 'object' || !('requestId' in reply)) {
      return
    }
    const { requestId, ok, value, error } = reply as {
      requestId: unknown
      ok?: unknown
      value?: unknown
      error?: unknown
    }
    const entry = typeof requestId === 'string' ? pending.get(requestId) : undefined
    if (!entry) {
      return
    }
    pending.delete(requestId as string)
    clearTimeout(entry.timer)
    if (ok === true) {
      entry.resolve(value)
    } else {
      entry.reject(new Error(typeof error === 'string' ? error : 'desktop_native_failed'))
    }
  })
}

export function requestDesktopNative<T>(
  command: string,
  args: Record<string, unknown> = {},
  timeoutMs = 10 * 60_000
): Promise<T> {
  const target = host
  if (!target) {
    return Promise.reject(new Error('desktop_window_not_connected'))
  }
  const requestId = randomUUID()
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId)
      reject(new Error(`desktop_native_timeout:${command}`))
    }, timeoutMs)
    timer.unref?.()
    pending.set(requestId, { resolve: resolve as (value: unknown) => void, reject, timer })
    // One window runs it: the request id is sent to that window alone, so only its reply matches.
    if (!target.sendToNewestWindow(DESKTOP_NATIVE_REQUEST_CHANNEL, { requestId, command, args })) {
      clearTimeout(timer)
      pending.delete(requestId)
      reject(new Error('desktop_window_not_connected'))
    }
  })
}

/** Fire-and-forget native calls (notifications, Dock badge) never surface a failure to the handler. */
export function sendDesktopNative(command: string, args: Record<string, unknown> = {}): void {
  void requestDesktopNative(command, args, 30_000).catch(() => undefined)
}
