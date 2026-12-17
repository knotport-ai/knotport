// Desktop notifications for the Tauri window: Knotport's own gating and copy (shared with Electron's
// main process), delivered by the shell's UNUserNotificationCenter, with click-to-focus routing.
import type { PreloadApi } from '../../../../preload/api-types'
import type {
  ConversationNoticeTarget,
  NotificationDispatchRequest,
  NotificationDispatchResult
} from '../../../../shared/notifications/notification-settings-types'
import { buildNotificationOptions } from '../../../../shared/notifications/notification-options'
import { isNotificationSourceEnabled } from '../../../../shared/notifications/notification-source-gate'
import { reserveNotificationCooldown } from '../../../../shared/notifications/notification-burst-cooldown'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'
import { translate } from '@/i18n/i18n'
import { getStoredSettings } from './preferences/web-preferences-store'
import { tauriNativeShell } from './tauri-native-shell'

export type Listener<T> = (value: T) => void
export type ActivateWorktree =
  Parameters<PreloadApi['ui']['onActivateWorktree']>[0] extends Listener<infer T> ? T : never
export type FocusTerminal =
  Parameters<PreloadApi['ui']['onFocusTerminal']>[0] extends Listener<infer T> ? T : never
export type FocusEditorTab =
  Parameters<PreloadApi['ui']['onFocusEditorTab']>[0] extends Listener<infer T> ? T : never

export function channel<T>(): {
  emit: (value: T) => void
  on: (listener: Listener<T>) => () => void
} {
  const listeners = new Set<Listener<T>>()
  return {
    emit: (value) => {
      for (const listener of listeners) {
        listener(value)
      }
    },
    on: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

const NOTIFICATION_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.Notifications-Settings.extension'

type NotificationTarget = { worktreeId: string; paneKey?: string; surface?: string }

export function createTauriNotificationsApi(emit: {
  activateWorktree: (value: ActivateWorktree) => void
  focusTerminal: (value: FocusTerminal) => void
  focusEditorTab: (value: FocusEditorTab) => void
}): Partial<PreloadApi['notifications']> {
  const activateWorktree = { emit: emit.activateWorktree }
  const focusTerminal = { emit: emit.focusTerminal }
  const focusEditorTab = { emit: emit.focusEditorTab }
  const recentNotifications = new Map<string, number>()
  const conversations = channel<ConversationNoticeTarget>()
  const targets = new Map<string, ConversationNoticeTarget>()
  const notificationTargets = new Map<string, NotificationTarget>()
  let notificationSeq = 0

  // A notification click reveals its workspace, then the chat or terminal pane it was about.
  tauriNativeShell.onNotificationClicked((id) => {
    const conversation = targets.get(id)
    if (conversation) {
      targets.delete(id)
      conversations.emit(conversation)
      return
    }
    const target = notificationTargets.get(id)
    notificationTargets.delete(id)
    if (!target) {
      return
    }
    const { worktreeId, paneKey } = target
    if (worktreeId.includes('::')) {
      activateWorktree.emit({ repoId: getRepoIdFromWorktreeId(worktreeId), worktreeId })
    }
    const pane = paneKey ? parsePaneKey(paneKey) : null
    if (!pane) {
      return
    }
    if (target.surface === 'agent-session') {
      focusEditorTab.emit({ tabId: pane.tabId, worktreeId, paneKey, userInitiated: true })
      return
    }
    focusTerminal.emit({
      tabId: pane.tabId,
      worktreeId,
      leafId: pane.leafId,
      ackPaneKeyOnSuccess: paneKey,
      flashFocusedPane: true,
      scrollToBottomIfOutputSinceLastView: true
    })
  })

  const dispatchNotification = async (
    request: NotificationDispatchRequest
  ): Promise<NotificationDispatchResult> => {
    const settings = getStoredSettings().notifications
    if (!settings || !isNotificationSourceEnabled(settings, request.source, request.agentState)) {
      return {
        delivered: false,
        reason: settings?.enabled === false ? 'disabled' : 'source-disabled'
      }
    }
    if (
      request.notificationSourceId !== undefined &&
      settings.mutedNotificationSourceIds?.includes(request.notificationSourceId)
    ) {
      return { delivered: false, reason: 'host-muted' }
    }
    if (settings.suppressWhenFocused && request.isActiveWorktree && document.hasFocus()) {
      return { delivered: false, reason: 'suppressed-focus' }
    }
    const dedupeKey = JSON.stringify([
      request.executionHost,
      request.attentionKey ?? request.worktreeId ?? request.worktreeLabel ?? 'global'
    ])
    if (
      request.source !== 'test' &&
      !reserveNotificationCooldown(recentNotifications, dedupeKey, Date.now())
    ) {
      return { delivered: false, reason: 'cooldown' }
    }
    const permission = await tauriNativeShell
      .requestNotificationPermission()
      .catch(() => 'denied' as const)
    if (permission !== 'granted') {
      return { delivered: false, reason: 'blocked-by-system' }
    }
    const options = buildNotificationOptions(request, (key, fallback) => translate(key, fallback))
    notificationSeq += 1
    const id = request.notificationId ?? `knotport-${Date.now()}-${notificationSeq}`
    if (request.conversation) {
      targets.set(id, request.conversation.target)
      if (targets.size > 256) {
        targets.delete(targets.keys().next().value!)
      }
    }
    if (request.worktreeId) {
      notificationTargets.set(id, {
        worktreeId: request.worktreeId,
        ...(request.paneKey ? { paneKey: request.paneKey } : {}),
        ...(request.surface ? { surface: request.surface } : {})
      })
    }
    const delivered = await tauriNativeShell
      .showNotification({
        id,
        title: options.title,
        body: options.body,
        sound: !options.silent && settings.customSoundId !== 'none'
      })
      .catch(() => false)
    return delivered ? { delivered: true } : { delivered: false, reason: 'not-displayed' }
  }

  return {
    supportsSoundFiles: false,
    onConversationOpen: conversations.on,
    dispatch: dispatchNotification,
    getPermissionStatus: async () => ({
      supported: true,
      platform: 'darwin',
      requested:
        (await tauriNativeShell.notificationPermission().catch(() => 'notDetermined')) !==
        'notDetermined'
    }),
    probeDelivery: async (args) => {
      const permission = await (
        args?.observeOnly
          ? tauriNativeShell.notificationPermission()
          : tauriNativeShell.requestNotificationPermission()
      ).catch(() => 'notDetermined' as const)
      return {
        state:
          permission === 'granted'
            ? 'delivered'
            : permission === 'denied'
              ? 'blocked'
              : args?.observeOnly
                ? 'unknown'
                : 'awaiting-decision',
        authoritative: true
      }
    },
    openSystemSettings: async () => {
      await tauriNativeShell.openUrl(NOTIFICATION_SETTINGS_URL).catch(() => undefined)
    }
  }
}
