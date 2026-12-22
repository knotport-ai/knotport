import { useTranslate } from '@/i18n/use-translate'
import type { BotDirectoryView } from '../../../../shared/conversations/bot-host-wire'
import { BotRebindButton, useBotRebind } from './BotRebindAction'
import { ChatDevicePendingReviewNotice } from './PeopleDevicePendingReviewNotice'

export type BotDirectoryNoticeStatus = Partial<
  Pick<BotDirectoryView, 'off' | 'blockedBy' | 'refusedBots' | 'signingKeyReplaceable'>
>

function refusedBotsMessage(
  t: ReturnType<typeof useTranslate>,
  refusedBots: BotDirectoryNoticeStatus['refusedBots']
): string {
  const refusedFor = (reason: string) => refusedBots?.some((bot) => bot.reason === reason)
  if (refusedFor('other_host_offline')) {
    return t('people.chat.botsOnOfflineComputer', 'Some bots are linked to an offline computer.')
  }
  if (refusedFor('other_host_online')) {
    return t('people.chat.botsOnOnlineComputer', 'Some bots are active on another computer.')
  }
  if (refusedFor('other_account')) {
    return t(
      'people.chat.botsBelongToAnotherAccount',
      'Some local bots belong to another account. Sign in with that account to use them here.'
    )
  }
  if (refusedFor('retired')) {
    return t('people.chat.botsRemovedFromAccount', 'Some bots were removed from your account.')
  }
  return t(
    'people.chat.botsBelongToAnotherHost',
    'Some bots are linked to another computer. Use the computer that owns them.'
  )
}

export function botDirectoryMessage(
  t: ReturnType<typeof useTranslate>,
  { off, blockedBy, refusedBots, signingKeyReplaceable }: BotDirectoryNoticeStatus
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
      return refusedBotsMessage(t, refusedBots)
    case 'sign-in':
      return t(
        'people.chat.botHostSignIn',
        'Sign in again on this computer to make its bots available here.'
      )
    case null:
    case undefined:
      return signingKeyReplaceable
        ? t(
            'people.chat.botKeyUnreadable',
            'Couldn’t unlock the key that links your bots to this computer.'
          )
        : null
  }
}

export function BotDirectoryNotice({
  className,
  ...status
}: BotDirectoryNoticeStatus & { className: string }): React.JSX.Element | null {
  const rebind = useBotRebind(status)
  const message = botDirectoryMessage(useTranslate(), status)
  return message ? (
    <p role="status" className={className}>
      {rebind.failure ?? message}
      {rebind.action ? (
        <>
          {' '}
          <BotRebindButton rebind={rebind} />
        </>
      ) : null}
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
    <BotDirectoryNotice
      off={directory.off}
      blockedBy={directory.blockedBy}
      refusedBots={directory.refusedBots}
      signingKeyReplaceable={directory.signingKeyReplaceable}
      className="mt-1.5 text-xs text-muted-foreground"
    />
  ) : null
}
