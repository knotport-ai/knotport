import { useEffect, useRef, useState } from 'react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { Button } from '../../ui/button'
import { NoticeSlot } from '../../ui/notice-slot'
import { BellRing, Bot, CircleDot, EyeOff, Siren } from 'lucide-react'
import { isMac } from '@/app-shell/chrome/app-window-chrome'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { useAppStore } from '@/store/index'
import {
  MacNotificationPermissionCard,
  useMacNotificationPermissionState
} from '@/components/notifications/mac-notification-permission-card'
import { NotificationSettingToggle } from './NotificationSettingToggle'
import { NotificationHostToggles } from './NotificationHostToggles'
import { NotificationSoundSection } from './NotificationSoundSection'
import { PerfNoticeToggles } from './PerfNoticeToggles'
import { sendNotificationSettingsTestNotification } from '@/components/notifications/notification-test-delivery'
import { BotItemStatusGlyph } from '@/components/bots/items/BotItemStatusGlyph'
import { useTranslate } from '@/i18n/use-translate'

type NotificationVolumeDraftState = {
  sourceVolume: number
  draft: number
}

function createNotificationVolumeDraftState(sourceVolume: number): NotificationVolumeDraftState {
  return {
    sourceVolume,
    draft: sourceVolume
  }
}

function resolveNotificationVolumeDraftState(
  state: NotificationVolumeDraftState,
  sourceVolume: number
): NotificationVolumeDraftState {
  return state.sourceVolume === sourceVolume
    ? state
    : createNotificationVolumeDraftState(sourceVolume)
}

type NotificationsPaneProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}

export function NotificationsPane({
  settings,
  updateSettings
}: NotificationsPaneProps): React.JSX.Element {
  const t = useTranslate()
  const notificationSettings = settings.notifications
  const notificationSettingsRef = useRef(notificationSettings)
  const [macPermissionState, refreshPermission, requestPermission] =
    useMacNotificationPermissionState(isMac && isLocalDesktopHost(), false)

  const updateNotificationSettings = async (
    updates: Partial<GlobalSettings['notifications']>
  ): Promise<void> => {
    const nextNotifications = {
      ...notificationSettingsRef.current,
      ...updates
    }
    notificationSettingsRef.current = nextNotifications
    await updateSettings({
      notifications: {
        ...nextNotifications
      }
    })
  }

  useEffect(() => {
    notificationSettingsRef.current = notificationSettings
  }, [notificationSettings])

  const [volumeDraftState, setVolumeDraftState] = useState(() =>
    createNotificationVolumeDraftState(notificationSettings.customSoundVolume)
  )
  const resolvedVolumeDraftState = resolveNotificationVolumeDraftState(
    volumeDraftState,
    notificationSettings.customSoundVolume
  )
  if (resolvedVolumeDraftState !== volumeDraftState) {
    setVolumeDraftState(resolvedVolumeDraftState)
  }
  const volumeDraft = resolvedVolumeDraftState.draft
  const setVolumeDraft = (value: number): void => {
    setVolumeDraftState((current) => ({
      ...resolveNotificationVolumeDraftState(current, notificationSettings.customSoundVolume),
      draft: value
    }))
  }

  const handleVolumeCommit = (value: number): void => {
    if (notificationSettingsRef.current.customSoundVolume !== value) {
      void updateNotificationSettings({ customSoundVolume: value })
    }
  }

  const handleSendTestNotification = async (): Promise<void> => {
    useAppStore.getState().recordFeatureInteraction('notifications')
    const showsMacPermissionCard = macPermissionState !== null
    const outcome = await sendNotificationSettingsTestNotification(
      notificationSettings,
      volumeDraft,
      // Inline delivery state replaces ambiguous macOS banner-check toasts.
      showsMacPermissionCard ? { suppressSystemPermissionToasts: true } : undefined
    )
    if (!showsMacPermissionCard) {
      return
    }
    if (outcome === 'delivered' || outcome === 'not-displayed') {
      refreshPermission()
    }
  }

  return (
    <>
      <NoticeSlot open={macPermissionState !== null} className="mb-0">
        <div className="pb-3">
          <MacNotificationPermissionCard state={macPermissionState} onRequest={requestPermission} />
        </div>
      </NoticeSlot>
      <SettingsGroup>
        <NotificationSettingToggle
          label={t('auto.components.settings.NotificationsPane.9c41a0d367', 'Enable notifications')}
          description={t(
            'auto.components.settings.NotificationsPane.deff6d30da',
            'Show desktop alerts for new messages and background activity.'
          )}
          checked={notificationSettings.enabled}
          onToggle={() => {
            if (!notificationSettings.enabled) {
              useAppStore.getState().recordFeatureInteraction('notifications')
            }
            void updateNotificationSettings({ enabled: !notificationSettings.enabled })
          }}
        />

        <NotificationSettingToggle
          icon={<Bot className="size-4" />}
          label={t('auto.components.settings.NotificationsPane.0acae1066d', 'Task complete')}
          description={t(
            'auto.components.settings.NotificationsPane.55f901a59b',
            'Notify me when an agent finishes work.'
          )}
          checked={notificationSettings.agentTaskComplete}
          disabled={!notificationSettings.enabled}
          onToggle={() =>
            void updateNotificationSettings({
              agentTaskComplete: !notificationSettings.agentTaskComplete
            })
          }
        />

        <NotificationSettingToggle
          icon={<BotItemStatusGlyph status="needs_you" size="menu" inheritColor />}
          label={t('auto.components.settings.NotificationsPane.05f5c5ab50', 'Agent needs input')}
          description={t(
            'auto.components.settings.NotificationsPane.e1b1724793',
            'Notify me when agents ask questions or request permission.'
          )}
          checked={notificationSettings.agentNeedsInput}
          disabled={!notificationSettings.enabled}
          onToggle={() =>
            void updateNotificationSettings({
              agentNeedsInput: !notificationSettings.agentNeedsInput
            })
          }
        />

        <NotificationSettingToggle
          icon={<Siren className="size-4" />}
          label={t('auto.components.settings.NotificationsPane.6bc7bd7b6e', 'Terminal bell')}
          description={t(
            'auto.components.settings.NotificationsPane.b6fc369244',
            'Notify me when a background terminal rings.'
          )}
          checked={notificationSettings.terminalBell}
          disabled={!notificationSettings.enabled}
          onToggle={() =>
            void updateNotificationSettings({
              terminalBell: !notificationSettings.terminalBell
            })
          }
        />

        <NotificationHostToggles
          mutedNotificationSourceIds={notificationSettings.mutedNotificationSourceIds}
          disabled={!notificationSettings.enabled}
          onChange={(hostIds, muted) =>
            void updateNotificationSettings({
              mutedNotificationSourceIds: muted
                ? [
                    ...new Set([
                      ...notificationSettingsRef.current.mutedNotificationSourceIds,
                      ...hostIds
                    ])
                  ]
                : notificationSettingsRef.current.mutedNotificationSourceIds.filter(
                    (id) => !hostIds.includes(id)
                  )
            })
          }
        />

        <NotificationSettingToggle
          icon={<EyeOff className="size-4" />}
          label={t('auto.components.settings.NotificationsPane.3b77513cd0', 'Hidden workspaces')}
          description={t(
            'auto.components.settings.NotificationsPane.e4b5e909ff',
            'Show unread dots and send alerts to this computer and your phone.'
          )}
          checked={notificationSettings.notifyHiddenWorkspaces}
          onToggle={() =>
            void updateNotificationSettings({
              notifyHiddenWorkspaces: !notificationSettings.notifyHiddenWorkspaces
            })
          }
        />

        {isMac && isLocalDesktopHost() ? (
          <NotificationSettingToggle
            icon={<CircleDot className="size-4" />}
            label={t('settings.notifications.dockUnreadBadge.label', 'Dock badge')}
            description={t(
              'settings.notifications.dockUnreadBadge.description',
              'Show the number of unread Activity items and unread messages.'
            )}
            checked={notificationSettings.dockUnreadBadge}
            onToggle={() =>
              void updateNotificationSettings({
                dockUnreadBadge: !notificationSettings.dockUnreadBadge
              })
            }
          />
        ) : null}

        <NotificationSoundSection
          notificationSettings={notificationSettings}
          notificationsEnabled={notificationSettings.enabled}
          volumeDraft={volumeDraft}
          onVolumeDraftChange={setVolumeDraft}
          onVolumeCommit={handleVolumeCommit}
          onUpdateNotificationSettings={updateNotificationSettings}
        />

        <NotificationSettingToggle
          label={t('auto.components.settings.NotificationsPane.badd7ed4cf', 'Mute while focused')}
          description={t(
            'auto.components.settings.NotificationsPane.2772d2f257',
            'Skip alerts for the workspace you’re viewing.'
          )}
          checked={notificationSettings.suppressWhenFocused}
          disabled={!notificationSettings.enabled}
          onToggle={() =>
            void updateNotificationSettings({
              suppressWhenFocused: !notificationSettings.suppressWhenFocused
            })
          }
        />

        <PerfNoticeToggles settings={settings} />

        <div data-settings-row="" className="flex flex-wrap items-center gap-2 py-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!notificationSettings.enabled}
            onClick={() => void handleSendTestNotification()}
            className="gap-2"
          >
            <BellRing className="size-3.5" />
            {t('auto.components.settings.NotificationsPane.f5b0498e1f', 'Send test notification')}
          </Button>
        </div>
      </SettingsGroup>
    </>
  )
}
