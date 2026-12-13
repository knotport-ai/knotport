import { useTranslate } from '@/i18n/use-translate'
import type {
  BotDirectoryBlock,
  BotDirectoryView
} from '../../../../shared/conversations/bot-host-wire'
import { ChatDevicePendingReviewNotice } from './PeopleDevicePendingReviewNotice'

type BotDirectoryNoticeStatus = {
  off?: boolean
  blockedBy?: BotDirectoryBlock | null
}

export function botDirectoryMessage(
  t: ReturnType<typeof useTranslate>,
  { off, blockedBy }: BotDirectoryNoticeStatus
): string | null {
  if (off) {
    return t(
      'people.chat.botDirectoryOff',
      'This computer does not register its bots. Use the computer that hosts the bot.'
    )
  }
  switch (blockedBy) {
    case 'account':
      return t(
        'people.chat.botsBelongToAnotherAccount',
        'Some local bots belong to another account. Sign in with that account to use them here.'
      )
    case 'host':
      return t(
        'people.chat.botsBelongToAnotherHost',
        'Some bots are linked to another computer. Use the computer that owns them.'
      )
    case 'sign-in':
      return t(
        'people.chat.botHostSignIn',
        'Sign in again on this computer to make its bots available here.'
      )
    case null:
    case undefined:
      return null
  }
}

export function BotDirectoryNotice({
  off,
  blockedBy,
  className
}: BotDirectoryNoticeStatus & { className: string }): React.JSX.Element | null {
  const message = botDirectoryMessage(useTranslate(), { off, blockedBy })
  return message ? (
    <p role="status" className={className}>
      {message}
    </p>
  ) : null
}

export function GroupBotDirectoryNotice({
  directory,
  devicePending,
  empty
}: {
  directory: BotDirectoryView | null
  devicePending?: boolean
  empty: boolean
}) {
  const t = useTranslate()
  if (devicePending) {
    return <ChatDevicePendingReviewNotice />
  }
  const preview = directory?.previewEnrollment
  if (preview && empty && !directory?.blockedBy) {
    return (
      <p
        role="status"
        data-preview-group-bots-empty=""
        className="mt-1.5 text-xs text-muted-foreground"
      >
        {preview.admittedIds.length > 0
          ? t(
              'people.chat.botNotRegistered',
              'This bot hasn’t synced yet. Try again after it connects.'
            )
          : t(
              'bots.previewPeople.emptyGroup',
              'Create a new bot in Live Preview and select “Make this bot available in People” to add it here.'
            )}
      </p>
    )
  }
  return directory ? (
    <BotDirectoryNotice {...directory} className="mt-1.5 text-xs text-muted-foreground" />
  ) : null
}
