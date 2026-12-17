import { app, Notification, type WebFrameMain } from 'electron'
import {
  CONVERSATION_NOTICE_OPEN,
  getEffectiveNotificationSoundId,
  type ConversationNoticeTarget,
  type NotificationDispatchRequest,
  type NotificationDispatchResult,
  type NotificationSettings
} from '../../../shared/notifications/notification-settings-types'
import { safelyRevealWindow } from '../../window/activation/focus-existing-window'
import { isBackgroundLaunch } from '../../window/activation/foreground-activation-policy'
import { getRepoIdFromWorktreeId } from '../../../shared/worktree/id'
import { parsePaneKey } from '../../../shared/workspace-layout/stable-pane-id'
import type { buildNotificationOptions } from '../../../shared/notifications/notification-options'
import { macosNotificationIdentity } from './macos-notification-center'
import {
  activeNotificationsById,
  logNativeNotificationFailure,
  retainNotificationUntilRelease,
  trackNotificationDisplay
} from './native-notification-lifecycle'
import { recordNotificationDeliveryOutcome } from './notification-permission-probe'
import { getTrustedUIRendererWindow } from '../ui'
import {
  cancelPendingDesktopNotification,
  closeDesktopNotification,
  showDesktopNotification
} from '../../notifications/desktop-notification'

// An activated banner may outlive its window. Keep the bounded target until the trusted
// renderer has installed its listener, even if the OS closes the banner after the click.
const pendingOpens = new Map<
  Notification,
  { target: ConversationNoticeTarget; release: () => void }
>()
let listeningFrame: WebFrameMain | null = null
// A loaded document can still be mounting the chat listener. Wait for its IPC registration.
export function flushConversationOpens(readyFrame?: WebFrameMain | null): void {
  if (readyFrame) {
    listeningFrame = readyFrame
  }
  if (!pendingOpens.size) {
    return
  }
  const win = getTrustedUIRendererWindow()
  if (
    !win ||
    win.isDestroyed() ||
    !listeningFrame ||
    win.webContents.mainFrame !== listeningFrame
  ) {
    return
  }
  if (win.webContents.isLoading?.()) {
    win.webContents.once('did-finish-load', () => flushConversationOpens())
    return
  }
  if (process.platform === 'darwin' && !isBackgroundLaunch()) {
    app.focus({ steal: true })
  }
  safelyRevealWindow(win)
  for (const [notice, entry] of pendingOpens) {
    try {
      win.webContents.send(CONVERSATION_NOTICE_OPEN, entry.target)
    } catch {
      return
    }
    pendingOpens.delete(notice)
    entry.release()
  }
}

export function deliverNativeNotification(
  args: NotificationDispatchRequest,
  notificationOptions: ReturnType<typeof buildNotificationOptions>,
  settings: NotificationSettings
): NotificationDispatchResult | Promise<NotificationDispatchResult> {
  if (getEffectiveNotificationSoundId(settings) !== 'system') {
    notificationOptions.silent = true
  }
  const notification = new Notification({
    ...notificationOptions,
    ...macosNotificationIdentity(args)
  })
  if (args.notificationId) {
    const previous = activeNotificationsById.get(args.notificationId)
    if (previous) {
      closeDesktopNotification(previous.notification)
      previous.release()
    }
  }

  // Retain the notification and click handler through display lifetime.
  let clickHandler: (() => void) | null = null
  let failedHandler: ((_event: unknown, error?: string) => void) | null = null
  const displayConfirmation = args.requireDisplayConfirmation
    ? trackNotificationDisplay(notification)
    : undefined
  const entryForId: { notification: Notification; release: () => void } | null = args.notificationId
    ? { notification, release: () => {} }
    : null
  const release = retainNotificationUntilRelease(notification, () => {
    cancelPendingDesktopNotification(notification)
    displayConfirmation?.cancel()
    if (clickHandler) {
      notification.removeListener('click', clickHandler)
      clickHandler = null
    }
    if (failedHandler) {
      notification.removeListener('failed', failedHandler)
      failedHandler = null
    }
    if (args.notificationId && activeNotificationsById.get(args.notificationId) === entryForId) {
      activeNotificationsById.delete(args.notificationId)
    }
  })
  if (entryForId && args.notificationId) {
    entryForId.release = release
    activeNotificationsById.set(args.notificationId, entryForId)
  }

  failedHandler = (_event, error) => {
    // A failed notification has no remaining activation target.
    logNativeNotificationFailure(args.source, error)
    // Feed permission-card fallback evidence.
    recordNotificationDeliveryOutcome('failed')
    release()
  }
  notification.on('failed', failedHandler)

  const worktreeId = args.worktreeId
  const paneTarget = args.paneKey ? parsePaneKey(args.paneKey) : null
  // Structured chat keys have synthetic leaves; reveal their unified tab instead of a nonexistent PTY pane.
  const chatTarget = args.surface === 'agent-session' ? paneTarget : null
  // Repo-less folder/floating workspaces still bind clicks through their pane target.
  const repoId = worktreeId?.includes('::') ? getRepoIdFromWorktreeId(worktreeId) : null
  const conversation = args.source === 'conversation' ? args.conversation?.target : undefined
  if (conversation || (worktreeId && (repoId !== null || paneTarget))) {
    clickHandler = () => {
      if (conversation) {
        pendingOpens.set(notification, { target: conversation, release })
        if (pendingOpens.size > 256) {
          const oldest = pendingOpens.keys().next().value!
          pendingOpens.get(oldest)?.release()
          pendingOpens.delete(oldest)
        }
        flushConversationOpens()
        return
      }
      const win = getTrustedUIRendererWindow()
      if (!win || win.isDestroyed()) {
        return
      }
      release()
      if (process.platform === 'darwin' && !isBackgroundLaunch()) {
        app.focus({ steal: true })
      }
      safelyRevealWindow(win)
      if (repoId !== null) {
        win.webContents.send('ui:activateWorktree', { repoId, worktreeId })
      }
      if (chatTarget) {
        win.webContents.send('ui:focusEditorTab', {
          tabId: chatTarget.tabId,
          worktreeId,
          paneKey: args.paneKey,
          userInitiated: true
        })
        return
      }
      if (!paneTarget) {
        return
      }
      // Stable leaf IDs select the exact split pane.
      win.webContents.send('ui:focusTerminal', {
        tabId: paneTarget.tabId,
        worktreeId,
        leafId: paneTarget.leafId,
        ackPaneKeyOnSuccess: args.paneKey,
        flashFocusedPane: true,
        scrollToBottomIfOutputSinceLastView: true
      })
    }
    notification.on('click', clickHandler)
  }

  const submitted = showDesktopNotification(notification, displayConfirmation?.start)

  if (displayConfirmation) {
    return displayConfirmation.result.then((displayed) => {
      if (!displayed) {
        release()
        return { delivered: false, reason: 'not-displayed' }
      }
      recordNotificationDeliveryOutcome('delivered')
      return { delivered: true }
    })
  }

  if (submitted instanceof Promise) {
    // Why: a stalled Linux service never receives the banner, so it is not announced.
    return submitted.then((shown) =>
      shown ? { delivered: true } : { delivered: false, reason: 'not-displayed' }
    )
  }
  return { delivered: true }
}
