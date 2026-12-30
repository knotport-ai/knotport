import { Bot, Siren } from 'lucide-react'
import { BotItemStatusGlyph } from '@/components/bots/items/BotItemStatusGlyph'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStateValue } from '@/store/retained-views/app-state-view'
import type { HostNotificationSettings } from '../../../../../shared/notifications/notification-settings-types'
import { Button } from '../../ui/button'
import { NoticeSlot } from '../../ui/notice-slot'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { useServerSettingValue, type HostSettingsReply } from '../host-scope/use-host-setting'
import { NotificationSettingToggle } from './NotificationSettingToggle'

function readHostNotificationSettings(
  settings: HostSettingsReply
): HostNotificationSettings | undefined {
  const value = settings.hostNotifications
  return value &&
    typeof value.enabled === 'boolean' &&
    typeof value.agentTaskComplete === 'boolean' &&
    typeof value.agentNeedsInput === 'boolean' &&
    typeof value.terminalBell === 'boolean'
    ? {
        enabled: value.enabled,
        agentTaskComplete: value.agentTaskComplete,
        agentNeedsInput: value.agentNeedsInput,
        terminalBell: value.terminalBell
      }
    : undefined
}

/** A server's own switches: they decide which of its agents' alerts it sends, including phone pushes. */
export function ServerNotificationsPane({
  environmentId
}: {
  environmentId: string
}): React.JSX.Element {
  const t = useTranslate()
  const hostName = useAppStateValue(
    (state) => state.runtimeEnvironments.find((entry) => entry.id === environmentId)?.name
  )
  const host = hostName ?? t('components.settings.notifications.server.fallbackHost', 'this server')
  const { setting, update, retry } = useServerSettingValue({
    environmentId,
    read: readHostNotificationSettings,
    updateFailedMessage: t(
      'components.settings.notifications.server.updateFailed',
      "Couldn't update notifications on {{host}}.",
      { host }
    )
  })
  const values = setting.state === 'ready' ? setting.value : null
  const toggle = (key: keyof HostNotificationSettings): void => {
    if (values) {
      void update({ hostNotifications: { [key]: !values[key] } })
    }
  }
  return (
    <SettingsGroup>
      <NoticeSlot key={environmentId} open={setting.state === 'error'}>
        <div
          role="alert"
          className="flex items-center justify-between gap-3 py-2 text-xs text-muted-foreground"
        >
          <span>
            {t(
              'components.settings.notifications.server.loadFailed',
              "Couldn't load notifications from {{host}}.",
              { host }
            )}
          </span>
          <Button type="button" size="sm" variant="outline" onClick={retry}>
            {t('components.settings.notifications.server.retry', 'Try again')}
          </Button>
        </div>
      </NoticeSlot>
      <NotificationSettingToggle
        label={t('auto.components.settings.NotificationsPane.9c41a0d367', 'Enable notifications')}
        description={
          setting.state === 'unsupported'
            ? t(
                'components.settings.notifications.server.unsupported',
                'Update Knotport on {{host}} to change its notifications here.',
                { host }
              )
            : t(
                'components.settings.notifications.server.enabledDescription',
                'Alerts {{host}} sends for its agents and terminals, including pushes to your phones.',
                { host }
              )
        }
        checked={values?.enabled ?? false}
        disabled={!values}
        onToggle={() => toggle('enabled')}
      />
      <NotificationSettingToggle
        icon={<Bot className="size-4" />}
        label={t('auto.components.settings.NotificationsPane.0acae1066d', 'Task complete')}
        description={t(
          'auto.components.settings.NotificationsPane.55f901a59b',
          'Notify me when an agent finishes work.'
        )}
        checked={values?.agentTaskComplete ?? false}
        disabled={!values?.enabled}
        onToggle={() => toggle('agentTaskComplete')}
      />
      <NotificationSettingToggle
        icon={<BotItemStatusGlyph status="needs_you" size="menu" inheritColor />}
        label={t('auto.components.settings.NotificationsPane.05f5c5ab50', 'Agent needs input')}
        description={t(
          'auto.components.settings.NotificationsPane.e1b1724793',
          'Notify me when agents ask questions or request permission.'
        )}
        checked={values?.agentNeedsInput ?? false}
        disabled={!values?.enabled}
        onToggle={() => toggle('agentNeedsInput')}
      />
      <NotificationSettingToggle
        icon={<Siren className="size-4" />}
        label={t('auto.components.settings.NotificationsPane.6bc7bd7b6e', 'Terminal bell')}
        description={t(
          'auto.components.settings.NotificationsPane.b6fc369244',
          'Notify me when a background terminal rings.'
        )}
        checked={values?.terminalBell ?? false}
        disabled={!values?.enabled}
        onToggle={() => toggle('terminalBell')}
      />
    </SettingsGroup>
  )
}
