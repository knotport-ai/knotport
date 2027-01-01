import { BrowserWindow, Notification, powerMonitor, webContents } from 'electron'
import { isResourceWindowVisible } from '../window/visibility/resource-view-admission'
import { readDesktopAwayState } from '../notifications/desktop-away-state'
import { TASK_NOTICE_OPEN } from '../../shared/bots/shared-task-approval'
import { getTrustedUIRendererWebContents } from '../ipc/ui'
import {
  closeDesktopNotification,
  showDesktopNotification
} from '../notifications/desktop-notification'
import type { RuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import { electronRendererWindows } from './electron-renderer-windows'
import { translateMain } from '../i18n/main-i18n'
import { encodeRepoIconPng } from './electron-repo-icon-png'
import { fetchWithElectronManualRedirects } from './electron-manual-redirect-fetch'
import { electronBrowserTabFaviconFetch } from './electron-browser-tab-favicon-fetch'
import { holdPowerSaveBlocker } from '../power/power-save-blocker-hold'
import { formatPlainTextPreview } from '../../shared/text/markdown-preview'
import {
  type ChosenNotificationSound,
  resolveChosenNotificationSound
} from './electron-notification-chosen-sound'

export const electronRuntimeDesktopSurface: RuntimeDesktopSurface = {
  translateNotification: translateMain,
  isAwayForMobileNotifications: () => readDesktopAwayState(powerMonitor),
  showNotification: ({ title, body, sound, task, signal, id }) => {
    if (!Notification.isSupported()) {
      return false
    }
    const cleanTitle = formatPlainTextPreview(title) || title
    const cleanBody = formatPlainTextPreview(body)
    const show = ({ silent, play }: ChosenNotificationSound): boolean | Promise<boolean> => {
      if (signal?.aborted) {
        // Answered meanwhile, so there is nothing left to show and nothing to try again.
        return true
      }
      const notification = new Notification({
        title: cleanTitle,
        body: cleanBody,
        silent,
        // Windows gives the id other rules, as in macosNotificationIdentity.
        ...(id && process.platform === 'darwin' ? { id } : {})
      })
      if (task) {
        notification.once('click', () => {
          if (signal?.aborted) {
            return
          }
          const target = getTrustedUIRendererWebContents()
          if (!target || target.isDestroyed()) {
            return
          }
          const window = BrowserWindow.fromWebContents(target)
          window?.show()
          window?.focus()
          target.send(TASK_NOTICE_OPEN, task)
        })
        signal?.addEventListener('abort', () => closeDesktopNotification(notification), {
          once: true
        })
      }
      const shown = showDesktopNotification(notification)
      play?.()
      return shown
    }
    const chosen = resolveChosenNotificationSound(sound)
    return chosen instanceof Promise ? chosen.then(show) : show(chosen)
  },
  sendToRenderers: (channel, payload) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed()) {
        continue
      }
      try {
        window.webContents.send(channel, payload)
      } catch {
        // A renderer can disappear between isDestroyed() and send().
      }
    }
  },
  ...electronRendererWindows,
  holdDisplayAwake: () => holdPowerSaveBlocker('prevent-display-sleep'),
  readScreenState: () => {
    // The shortest display-sleep setting is a minute, so a shorter idle can't mean a sleeping display.
    const state = powerMonitor.getSystemIdleState(60)
    return state === 'locked' || state === 'idle' ? state : 'active'
  },
  onScreenLocked: (listener) => {
    powerMonitor.on('lock-screen', listener)
    return () => powerMonitor.off('lock-screen', listener)
  },
  isResourceViewVisible: (rendererId) => {
    const renderer = webContents.fromId(rendererId)
    return isResourceWindowVisible(renderer ? BrowserWindow.fromWebContents(renderer) : null)
  },
  // Phone icons (repo icons, browser tab favicons) are fetched and shrunk to data URLs here.
  encodeRepoIconPng,
  fetchRepoIcon: (url, init) => fetchWithElectronManualRedirects(url, init),
  browserTabFaviconFetch: electronBrowserTabFaviconFetch
}
