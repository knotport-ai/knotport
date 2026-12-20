// @protected-copy scope=file
import calendarIcon from '@/assets/connector-brands/apple-calendar.svg'
import remindersIcon from '@/assets/connector-brands/apple-reminders.svg'
import type { Translate } from '@/i18n/use-translate'
import type { AppleAuthorization, AppleSource } from '../../../../shared/bots/apple-events'

export function AppleIcon({
  source,
  className = 'size-10 shrink-0'
}: {
  source: AppleSource
  className?: string
}) {
  return (
    <img
      src={source === 'apple-calendar' ? calendarIcon : remindersIcon}
      alt=""
      className={className}
      draggable={false}
    />
  )
}

export function appleStatusText(state: AppleAuthorization, t: Translate) {
  switch (state) {
    case 'fullAccess':
      return t('apple.full', 'Full Access')
    case 'denied':
      return t('apple.denied', 'Access denied')
    case 'restricted':
      return t('apple.restricted', 'Access restricted by macOS')
    case 'writeOnly':
      return t('apple.writeOnly', 'Write-only access cannot read events.')
    case 'notDetermined':
      return t('apple.pending', 'Permission not requested')
    case 'unsupported':
      return t('apple.unsupported', 'Requires the desktop app on macOS 14 or later.')
  }
}

export function appleConsentDetails(source: AppleSource, t: Translate) {
  const service =
    source === 'apple-calendar'
      ? t('apple.calendar', 'Apple Calendar')
      : t('apple.reminders', 'Apple Reminders')
  return {
    service,
    icon: <AppleIcon source={source} />,
    unlocks: (
      <>
        {source === 'apple-calendar'
          ? t('apple.events', 'Read events and create or update events you approve.')
          : t('apple.tasks', 'Read reminders and create, edit or complete reminders you approve.')}
        <p className="mt-1">
          {t(
            'apple.model',
            'Results go to this chat’s model, including a hosted model when you use one.'
          )}
        </p>
      </>
    ),
    control: t(
      'apple.control',
      'Disconnect this bot in Connectors or revoke Full Access in System Settings.'
    ),
    review: t('apple.review', 'Review each change on your Mac before it is saved.')
  }
}
