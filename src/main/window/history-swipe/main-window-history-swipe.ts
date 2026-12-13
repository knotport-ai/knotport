import { ipcMain, screen, systemPreferences, type BrowserWindow } from 'electron'
import {
  HISTORY_SWIPE_ENABLE_CHANNEL,
  HISTORY_SWIPE_EVENT_CHANNEL,
  type HistorySwipeEvent
} from '../../../shared/history-swipe/history-swipe-events'
import { addFanoutListener } from '../../runtime/events/event-listener-fanout'
import {
  subscribeTrackpadScrollPhases,
  type TrackpadScrollPhase
} from './trackpad-scroll-phase-monitor'

// macOS media source ids are `window:<CGWindowID>:0`, and the CGWindowID is the NSWindow number.
function macWindowNumber(window: BrowserWindow): number | null {
  const match = /^window:(\d+):/.exec(window.getMediaSourceId())
  return match ? Number(match[1]) : null
}

/**
 * Relays trackpad finger down/lift (and legacy three-finger swipes) to the main window's renderer,
 * which tracks the gesture. Only the focused main window watches while the setting is on.
 */
export function installMainWindowHistorySwipe(window: BrowserWindow): () => void {
  if (process.platform !== 'darwin') {
    return () => {}
  }
  const contents = window.webContents
  let enabled = false
  let watching = false
  let unsubscribePhases: (() => void) | null = null
  let windowNumber: number | null = null
  let phaseInProgress = false

  const send = (event: HistorySwipeEvent): void => {
    if (!window.isDestroyed() && !contents.isDestroyed()) {
      contents.send(HISTORY_SWIPE_EVENT_CHANNEL, event)
    }
  }
  const canWatch = (): boolean =>
    enabled &&
    !window.isDestroyed() &&
    !contents.isDestroyed() &&
    window.isVisible() &&
    !window.isMinimized() &&
    window.isFocused()

  const onPhase = (phase: TrackpadScrollPhase, number: number, ageMs: number): void => {
    if (!watching || !canWatch() || number !== windowNumber) {
      return
    }
    // Follow System Settings > Trackpad > Swipe between pages (two fingers).
    if (phase === 'begin' && !systemPreferences.isSwipeTrackingFromScrollEventsEnabled()) {
      return
    }
    if (phase !== 'begin' && !phaseInProgress) {
      return
    }
    phaseInProgress = phase === 'begin'
    send(phase === 'lift' ? { kind: 'lift', ageMs } : { kind: phase })
  }
  const onSwipe = (_event: Electron.Event, direction: string): void => {
    if (!watching || !canWatch() || (direction !== 'left' && direction !== 'right')) {
      return
    }
    const cursor = screen.getCursorScreenPoint()
    const bounds = window.getContentBounds()
    // Page coordinates: content-relative points scaled by the renderer's UI zoom.
    const zoom = contents.getZoomFactor() || 1
    // AppKit reports the legacy swipe like Chromium and VS Code read it: left is back.
    send({
      kind: 'flick',
      direction: direction === 'left' ? 'back' : 'forward',
      x: (cursor.x - bounds.x) / zoom,
      y: (cursor.y - bounds.y) / zoom
    })
  }
  const sync = (): void => {
    const next = canWatch()
    if (next === watching) {
      return
    }
    watching = next
    phaseInProgress = false
    if (next) {
      windowNumber ??= macWindowNumber(window)
      unsubscribePhases = windowNumber === null ? null : subscribeTrackpadScrollPhases(onPhase)
      window.on('swipe', onSwipe)
    } else {
      unsubscribePhases?.()
      unsubscribePhases = null
      if (!window.isDestroyed()) {
        window.off('swipe', onSwipe)
      }
    }
    send({ kind: 'armed', armed: unsubscribePhases !== null })
  }
  const onDocumentNavigation = (details: {
    isMainFrame: boolean
    isSameDocument: boolean
  }): void => {
    if (details.isMainFrame && !details.isSameDocument) {
      // The next document says again whether the gesture is on.
      enabled = false
      sync()
    }
  }
  const releaseEnable = addFanoutListener(
    ipcMain,
    HISTORY_SWIPE_ENABLE_CHANNEL,
    (event: Electron.IpcMainEvent, value: unknown) => {
      if (event.sender !== contents || event.senderFrame !== contents.mainFrame) {
        return
      }
      enabled = value === true
      // A renderer that turned the gesture on again needs its arming state resent.
      if (enabled && watching) {
        send({ kind: 'armed', armed: unsubscribePhases !== null })
      }
      sync()
    }
  )
  window.on('show', sync)
  window.on('hide', sync)
  window.on('minimize', sync)
  window.on('restore', sync)
  window.on('focus', sync)
  window.on('blur', sync)
  contents.on('did-start-navigation', onDocumentNavigation)
  return () => {
    releaseEnable()
    enabled = false
    sync()
    if (!window.isDestroyed()) {
      window.off('show', sync)
      window.off('hide', sync)
      window.off('minimize', sync)
      window.off('restore', sync)
      window.off('focus', sync)
      window.off('blur', sync)
    }
    if (!contents.isDestroyed()) {
      contents.off('did-start-navigation', onDocumentNavigation)
    }
  }
}
