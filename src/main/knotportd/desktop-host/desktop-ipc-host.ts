// The desktop contract (`window.api`) served from knotportd to the local Tauri window: the same
// channel names Electron's main registers, so handlers move here unchanged and Electron can retire.
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import type { IpcHandleListener, IpcHandleRegistrar } from '../../ipc/lazy-ipc-handle-group'

export type DesktopIpcBroadcast = { channel: string; args: unknown[] }
type DesktopIpcMessageListener = (event: IpcMainEvent, ...args: any[]) => void

type LazyGroup = {
  channels: ReadonlySet<string>
  load: (ipc: IpcHandleRegistrar) => Promise<void>
  loading: Promise<void> | null
}

/** The one Tauri window, as Electron handlers see their sender: `send` reaches it as a broadcast. */
export const DESKTOP_WINDOW_CONTENTS_ID = 1
const noop = (): void => {}
const mainFrame = { routingId: DESKTOP_WINDOW_CONTENTS_ID, url: 'tauri://localhost/' }
export const desktopWindowContents = {
  id: DESKTOP_WINDOW_CONTENTS_ID,
  mainFrame,
  isDestroyed: () => false,
  isCrashed: () => false,
  isLoading: () => false,
  isFocused: () => true,
  getType: () => 'window',
  getURL: () => mainFrame.url,
  getOSProcessId: () => process.pid,
  getProcessId: () => process.pid,
  send: (channel: string, ...args: unknown[]) => broadcastToDesktopHost(channel, ...args),
  on: noop,
  once: noop,
  off: noop,
  removeListener: noop,
  setMaxListeners: noop
}

export class DesktopIpcHost implements IpcHandleRegistrar {
  private readonly handlers = new Map<string, IpcHandleListener>()
  private readonly messageListeners = new Map<string, Set<DesktopIpcMessageListener>>()
  private readonly lazyGroups: LazyGroup[] = []
  private readonly listeners = new Set<(event: DesktopIpcBroadcast) => void>()
  private readonly event = {
    sender: desktopWindowContents,
    senderFrame: mainFrame,
    processId: process.pid,
    frameId: DESKTOP_WINDOW_CONTENTS_ID,
    ports: [],
    reply: (channel: string, ...args: unknown[]) => this.broadcast(channel, ...args)
  } as unknown as IpcMainInvokeEvent & IpcMainEvent

  handle(channel: string, listener: IpcHandleListener): void {
    this.handlers.set(channel, listener)
  }

  removeHandler(channel: string): void {
    this.handlers.delete(channel)
  }

  /** `ipcMain.on`: channels the window `send`s without waiting for an answer. */
  onMessage(channel: string, listener: DesktopIpcMessageListener): void {
    let listeners = this.messageListeners.get(channel)
    if (!listeners) {
      listeners = new Set()
      this.messageListeners.set(channel, listeners)
    }
    listeners.add(listener)
  }

  removeMessageListener(channel: string, listener?: DesktopIpcMessageListener): void {
    if (listener) {
      this.messageListeners.get(channel)?.delete(listener)
    } else {
      this.messageListeners.delete(channel)
    }
  }

  /** Registers channels now and loads their module on first invoke, like `registerLazyIpcHandleGroup`. */
  handleLazy(channels: readonly string[], load: (ipc: IpcHandleRegistrar) => Promise<void>): void {
    this.lazyGroups.push({ channels: new Set(channels), load, loading: null })
  }

  has(channel: string): boolean {
    return this.channels().includes(channel)
  }

  channels(): string[] {
    const names = new Set([...this.handlers.keys(), ...this.messageListeners.keys()])
    for (const group of this.lazyGroups) {
      for (const channel of group.channels) {
        names.add(channel)
      }
    }
    return [...names].sort()
  }

  async invoke(channel: string, args: readonly unknown[]): Promise<unknown> {
    let handler = this.handlers.get(channel)
    if (!handler) {
      const group = this.lazyGroups.find((entry) => entry.channels.has(channel))
      if (group) {
        group.loading ??= group.load(this).catch((error: unknown) => {
          group.loading = null
          throw error
        })
        await group.loading
        handler = this.handlers.get(channel)
      }
    }
    if (handler) {
      return handler(this.event, ...args)
    }
    const listeners = this.messageListeners.get(channel)
    if (listeners?.size) {
      for (const listener of listeners) {
        listener(this.event, ...args)
      }
      return undefined
    }
    throw new Error(`desktop_host_channel_unavailable:${channel}`)
  }

  broadcast(channel: string, ...args: unknown[]): void {
    for (const listener of this.listeners) {
      try {
        listener({ channel, args })
      } catch {
        // One closed subscription must not stop the others.
      }
    }
  }

  /** Delivers to the newest window stream only, so one native action runs once. */
  sendToNewestWindow(channel: string, ...args: unknown[]): boolean {
    const newest = [...this.listeners].at(-1)
    if (!newest) {
      return false
    }
    newest({ channel, args })
    return true
  }

  onBroadcast(listener: (event: DesktopIpcBroadcast) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

let installed: DesktopIpcHost | null = null

export function installDesktopIpcHost(host: DesktopIpcHost | null): void {
  installed = host
}

export function getDesktopIpcHost(): DesktopIpcHost | null {
  return installed
}

/** The host Electron-style registrations land in; created on first use so import order cannot drop them. */
export function ensureDesktopIpcHost(): DesktopIpcHost {
  installed ??= new DesktopIpcHost()
  return installed
}

/** Broadcasts to the local desktop window when one is attached; a headless knotportd has none. */
export function broadcastToDesktopHost(channel: string, ...args: unknown[]): void {
  installed?.broadcast(channel, ...args)
}

export function isTauriLocalDesktopProcess(): boolean {
  return process.env.KNOTPORT_TAURI_LOCAL_DESKTOP === '1'
}
