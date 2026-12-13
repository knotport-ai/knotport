// `electron` in the Tauri web build: the real preload bridges (src/preload/desktop-api.ts) call this
// ipcRenderer, which reaches knotportd's desktop host for the channels it serves. Any other channel
// throws DESKTOP_CHANNEL_NOT_SERVED so the caller keeps the web implementation.
import { callRuntimeResult } from '../../runtime/client/web-runtime-calls'
import { desktopIpc, type DesktopIpcListener } from './desktop-host-ipc'

export const DESKTOP_CHANNEL_NOT_SERVED = 'desktop_channel_not_served'
// Electron's invoke has no timeout; browser sign-ins and model downloads wait on the person.
const FORWARDED_INVOKE_TIMEOUT_MS = 30 * 60_000

export class DesktopChannelNotServedError extends Error {
  constructor(readonly channel: string) {
    super(`${DESKTOP_CHANNEL_NOT_SERVED}:${channel}`)
  }
}

export function isDesktopChannelNotServed(error: unknown): boolean {
  return error instanceof DesktopChannelNotServedError
}

let served: ReadonlySet<string> | null = null
let loading: Promise<ReadonlySet<string> | null> | null = null

/** The channels knotportd serves this window, or null while the local runtime is not reachable yet
 *  (or is too old to have a desktop host). */
export function loadServedDesktopChannels(): Promise<ReadonlySet<string> | null> {
  if (served) {
    return Promise.resolve(served)
  }
  loading ??= callRuntimeResult<{ channels: string[] }>('desktopHost.channels')
    .then((result) => {
      served = new Set(result.channels)
      return served
    })
    .catch(() => null)
    .finally(() => {
      loading = null
    })
  return loading
}

function assertServedNow(channel: string): void {
  if (!served?.has(channel)) {
    throw new DesktopChannelNotServedError(channel)
  }
}

export const ipcRenderer = {
  async invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    const channels = await loadServedDesktopChannels()
    if (!channels?.has(channel)) {
      throw new DesktopChannelNotServedError(channel)
    }
    return desktopIpc.invokeWithTimeout(FORWARDED_INVOKE_TIMEOUT_MS, channel, ...args)
  },
  send(channel: string, ...args: unknown[]): void {
    assertServedNow(channel)
    void desktopIpc.invoke(channel, ...args).catch((error: unknown) => {
      console.warn(`[desktop-host] ${channel} failed:`, error)
    })
  },
  sendSync(channel: string): never {
    throw new DesktopChannelNotServedError(channel)
  },
  postMessage(channel: string): never {
    throw new DesktopChannelNotServedError(channel)
  },
  on(channel: string, listener: DesktopIpcListener) {
    desktopIpc.on(channel, listener)
    return ipcRenderer
  },
  once(channel: string, listener: DesktopIpcListener) {
    const once = (event: unknown, ...args: unknown[]): void => {
      desktopIpc.removeListener(channel, once)
      listener(event, ...args)
    }
    desktopIpc.on(channel, once)
    return ipcRenderer
  },
  off(channel: string, listener: DesktopIpcListener) {
    desktopIpc.removeListener(channel, listener)
    return ipcRenderer
  },
  removeListener(channel: string, listener: DesktopIpcListener) {
    desktopIpc.removeListener(channel, listener)
    return ipcRenderer
  },
  removeAllListeners() {
    return ipcRenderer
  }
}

function notServed(name: string): () => never {
  return () => {
    throw new DesktopChannelNotServedError(name)
  }
}

export const contextBridge = {
  exposeInMainWorld: notServed('contextBridge.exposeInMainWorld'),
  executeInMainWorld: notServed('contextBridge.executeInMainWorld')
}
export const webFrame = {
  setZoomLevel: notServed('webFrame.setZoomLevel'),
  getZoomLevel: notServed('webFrame.getZoomLevel'),
  setZoomFactor: notServed('webFrame.setZoomFactor'),
  getZoomFactor: notServed('webFrame.getZoomFactor'),
  setVisualZoomLevelLimits: notServed('webFrame.setVisualZoomLevelLimits')
}
export const webUtils = { getPathForFile: notServed('webUtils.getPathForFile') }

export default { ipcRenderer, contextBridge, webFrame, webUtils }
