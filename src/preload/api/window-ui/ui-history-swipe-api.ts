import { ipcRenderer } from 'electron'
import {
  HISTORY_SWIPE_ENABLE_CHANNEL,
  HISTORY_SWIPE_EVENT_CHANNEL,
  parseHistorySwipeEvent,
  type HistorySwipeEvent
} from '../../../shared/history-swipe/history-swipe-events'

export type HistorySwipeUiApi = {
  onHistorySwipeEvent: (callback: (event: HistorySwipeEvent) => void) => () => void
  /** Main watches trackpad phases for this window only while the gesture setting is on. */
  setHistorySwipeEnabled: (enabled: boolean) => void
}

export const historySwipeUiApi = {
  onHistorySwipeEvent: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, value: unknown): void => {
      const event = parseHistorySwipeEvent(value)
      if (event) {
        callback(event)
      }
    }
    ipcRenderer.on(HISTORY_SWIPE_EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(HISTORY_SWIPE_EVENT_CHANNEL, listener)
  },
  setHistorySwipeEnabled: (enabled) => ipcRenderer.send(HISTORY_SWIPE_ENABLE_CHANNEL, enabled)
} satisfies HistorySwipeUiApi
