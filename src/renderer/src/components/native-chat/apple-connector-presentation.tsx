// @protected-copy scope=file
import calendarIcon from '@/assets/connector-brands/apple-calendar.svg'
import remindersIcon from '@/assets/connector-brands/apple-reminders.svg'
import contactsIcon from '@/assets/connector-brands/apple-contacts.svg'
import foldersIcon from '@/assets/connector-brands/selected-folders.svg'
import type { Translate } from '@/i18n/use-translate'
import type { AppleAuthorization, AppleSource } from '../../../../shared/bots/apple-events'

const appleIcons: Record<AppleSource, string> = {
  'apple-calendar': calendarIcon,
  'apple-reminders': remindersIcon,
  'apple-contacts': contactsIcon,
  'selected-folders': foldersIcon
}

export function AppleIcon({
  source,
  className = 'size-10 shrink-0'
}: {
  source: AppleSource
  className?: string
}) {
  return <img src={appleIcons[source]} alt="" className={className} draggable={false} />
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

export function isAppleReadOnly(source: AppleSource) {
  return source === 'selected-folders' || source === 'apple-contacts'
}

export function appleCapabilities(source: AppleSource, t: Translate) {
  switch (source) {
    case 'apple-calendar':
      return t('apple.events', 'Read events and create or update events you approve.')
    case 'apple-reminders':
      return t('apple.tasks', 'Read reminders and create, edit or complete reminders you approve.')
    case 'apple-contacts':
      return t(
        'apple.contactLookup',
        'Look up specific contacts by name, email address, or phone number.'
      )
    case 'selected-folders':
      return t(
        'apple.folderRead',
        'List entries, view file details, and read UTF-8 text in the folders you select.'
      )
  }
}

export function appleFolderStatus(status: { folders?: { available: boolean }[] }, t: Translate) {
  if (status.folders?.some((folder) => folder.available)) {
    return t('apple.foldersSelected', 'Folders selected')
  }
  return status.folders?.length
    ? t('apple.foldersUnavailable', 'Selected folders unavailable')
    : t('apple.noFolders', 'No folders selected')
}

export function appleConsentDetails(source: AppleSource, t: Translate) {
  const service = {
    'apple-calendar': () => t('apple.calendar', 'Apple Calendar'),
    'apple-reminders': () => t('apple.reminders', 'Apple Reminders'),
    'apple-contacts': () => t('apple.contacts', 'Apple Contacts'),
    'selected-folders': () => t('apple.folders', 'Selected Folders')
  }[source]()
  const readOnly = isAppleReadOnly(source)
  return {
    service,
    icon: <AppleIcon source={source} />,
    ...(readOnly && { consentIcon: <AppleIcon source={source} className="size-12 shrink-0" /> }),
    unlocks: (
      <>
        {appleCapabilities(source, t)}
        <p className="mt-1">
          {t(
            'apple.model',
            'Results go to this chat’s model, including a hosted model when you use one.'
          )}
        </p>
      </>
    ),
    control:
      source === 'selected-folders'
        ? t(
            'apple.folderControl',
            'Remove a folder or disconnect this bot at any time in Connectors.'
          )
        : source === 'apple-contacts'
          ? t(
              'apple.contactsControl',
              'Disconnect this bot in Connectors or revoke Contacts permission in System Settings.'
            )
          : t(
              'apple.control',
              'Disconnect this bot in Connectors or revoke Full Access in System Settings.'
            ),
    ...(readOnly && { reviewTitle: t('apple.readOnly', 'Read-only access') }),
    review:
      source === 'selected-folders'
        ? t(
            'apple.folderConsent',
            'You choose which folders this bot can read in your private chats during this app session.'
          )
        : source === 'apple-contacts'
          ? t(
              'apple.contactsConsent',
              'Only private owner chats can use Contacts during this app session. Each search returns up to 25 matches.'
            )
          : t('apple.review', 'Review each change on your Mac before it is saved.')
  }
}
