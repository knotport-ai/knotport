import { contextBridge, ipcRenderer } from 'electron'
import { HIDDEN_WINDOW_FRAME_PUMP_STOP_CHANNEL } from '../shared/app-lifecycle/windows/hidden-window-frame-pump'
import { installHiddenWindowFramePump } from './renderer/hidden-window-frame-pump'
import { installBrowserFindListener } from './renderer/renderer-runtime'
import { exposeLayoutOwner } from './renderer/layout-owner-bridge'
import { desktopApi as api } from './desktop-api'

installBrowserFindListener()

exposeLayoutOwner(process.argv)

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  window.api = api
}

installHiddenWindowFramePump(
  process.argv,
  (stop) => ipcRenderer.once(HIDDEN_WINDOW_FRAME_PUMP_STOP_CHANNEL, stop),
  {
    rootStyle: () => document.documentElement?.style ?? null,
    requestAnimationFrame: (callback) => window.requestAnimationFrame(callback),
    every: (callback, ms) => {
      const handle = window.setInterval(callback, ms)
      return () => window.clearInterval(handle)
    }
  }
)
