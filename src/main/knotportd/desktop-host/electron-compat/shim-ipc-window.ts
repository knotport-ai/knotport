// ipcMain and the one Tauri window, as Electron main's IPC modules see them inside knotportd.
import { EventEmitter } from 'node:events'
import {
  DESKTOP_WINDOW_CONTENTS_ID,
  desktopWindowContents,
  ensureDesktopIpcHost
} from '../desktop-ipc-host'
import { sendDesktopNative } from '../desktop-native-bridge'
import { noop } from './shim-properties'

// ── ipcMain ──
const ipcEmitter = new EventEmitter()
export const ipcMain = Object.assign(ipcEmitter, {
  handle: (channel: string, listener: (...args: any[]) => unknown) =>
    ensureDesktopIpcHost().handle(channel, listener),
  handleOnce: (channel: string, listener: (...args: any[]) => unknown) => {
    const host = ensureDesktopIpcHost()
    host.handle(channel, (...args: any[]) => {
      host.removeHandler(channel)
      return listener(...args)
    })
  },
  removeHandler: (channel: string) => ensureDesktopIpcHost().removeHandler(channel),
  on(channel: string, listener: (...args: any[]) => void) {
    ensureDesktopIpcHost().onMessage(channel, listener)
    return ipcMain
  },
  once(channel: string, listener: (...args: any[]) => void) {
    const host = ensureDesktopIpcHost()
    const once = (...args: any[]): void => {
      host.removeMessageListener(channel, once)
      listener(...args)
    }
    host.onMessage(channel, once)
    return ipcMain
  },
  off(channel: string, listener: (...args: any[]) => void) {
    ensureDesktopIpcHost().removeMessageListener(channel, listener)
    return ipcMain
  },
  removeListener(channel: string, listener: (...args: any[]) => void) {
    ensureDesktopIpcHost().removeMessageListener(channel, listener)
    return ipcMain
  },
  removeAllListeners(channel?: string) {
    if (channel) {
      ensureDesktopIpcHost().removeMessageListener(channel)
    }
    return ipcMain
  }
})

// ── the window ──
const windowEmitter = new EventEmitter()
export const desktopWindow = Object.assign(windowEmitter, {
  id: DESKTOP_WINDOW_CONTENTS_ID,
  webContents: desktopWindowContents,
  isDestroyed: () => false,
  isVisible: () => true,
  isFocused: () => true,
  isMinimized: () => false,
  isMaximized: () => false,
  isFullScreen: () => false,
  isNormal: () => true,
  getTitle: () => 'Knotport',
  getBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
  getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
  getNativeWindowHandle: () => Buffer.alloc(0),
  minimize: () => sendDesktopNative('window_minimize'),
  maximize: () => sendDesktopNative('window_toggle_maximize'),
  unmaximize: () => sendDesktopNative('window_toggle_maximize'),
  close: () => sendDesktopNative('window_close'),
  // Showing or focusing would steal focus; the Tauri shell owns window visibility.
  show: noop,
  showInactive: noop,
  focus: noop,
  blur: noop,
  hide: noop,
  setTitle: noop,
  setProgressBar: noop,
  flashFrame: noop,
  setRepresentedFilename: noop,
  setDocumentEdited: noop
})

export class BrowserWindow {
  static getAllWindows(): (typeof desktopWindow)[] {
    return [desktopWindow]
  }
  static getFocusedWindow(): typeof desktopWindow {
    return desktopWindow
  }
  static fromWebContents(): typeof desktopWindow {
    return desktopWindow
  }
  static fromId(id: number): typeof desktopWindow | null {
    return id === DESKTOP_WINDOW_CONTENTS_ID ? desktopWindow : null
  }
  constructor() {
    throw new Error('knotportd opens no Electron windows; the Tauri shell owns windows')
  }
}
export const BaseWindow = BrowserWindow

export const webContents = {
  fromId: (id: number) => (id === DESKTOP_WINDOW_CONTENTS_ID ? desktopWindowContents : undefined),
  fromFrame: () => desktopWindowContents,
  getAllWebContents: () => [desktopWindowContents],
  getFocusedWebContents: () => desktopWindowContents
}
export const webFrameMain = { fromId: () => desktopWindowContents.mainFrame }
