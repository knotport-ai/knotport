// @protected-copy scope=file
import calendarIcon from '@/assets/connector-brands/apple-calendar.svg'
import remindersIcon from '@/assets/connector-brands/apple-reminders.svg'
import { useState } from 'react'
import { toast } from 'sonner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import {
  APPLE_SOURCES,
  appleReady,
  type AppleSource,
  type AppleAuthorization,
  type AppleAccessRequest
} from '../../../../shared/bots/apple-events'
import { CompactConnectorCard } from './ConnectorConsentDialog'
import { NativeChatCardStatus } from './NativeChatCardFrame'
import { useNativeChatOffer } from './NativeChatOfferActions'
import { readAppleAccess, useAppleAccess } from './apple-access'

function AppleIcon({ source }: { source: AppleSource }) {
  return (
    <img
      src={source === 'apple-calendar' ? calendarIcon : remindersIcon}
      alt=""
      className="size-10 shrink-0"
      draggable={false}
    />
  )
}

function statusText(state: AppleAuthorization, t: Translate) {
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
export function AppleConnectorCard({
  bot,
  source,
  messageId
}: {
  bot: Bot
  source: AppleSource
  messageId?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const status = useAppleAccess(bot, source)
  const [busy, setBusy] = useState(false)
  const answer = useNativeChatOffer(bot.id, messageId ?? source)
  if (!status) {
    return null
  }
  const ready = appleReady(status)
  const state = status.authorization
  const canConnect = state === 'notDetermined' || state === 'writeOnly' || state === 'fullAccess'
  const settings = !messageId
  const run = (action: AppleAccessRequest['action']) => {
    setBusy(true)
    void readAppleAccess(bot, source, action)
      .catch(() =>
        toast.error(t('apple.failed', 'Could not change access. Try again on your Mac.'))
      )
      .finally(() => setBusy(false))
  }
  const service =
    source === 'apple-calendar'
      ? t('apple.calendar', 'Apple Calendar')
      : t('apple.reminders', 'Apple Reminders')
  return (
    <CompactConnectorCard
      service={service}
      botName={bot.name}
      icon={<AppleIcon source={source} />}
      unlocks={
        <>
          {source === 'apple-calendar'
            ? t('apple.events', 'Read events and create or update events you approve.')
            : t(
                'apple.tasks',
                'Read reminders and create, edit or complete reminders you approve.'
              )}
          <p className="mt-1">
            {t(
              'apple.model',
              'Results go to this chat’s model, including a hosted model when you use one.'
            )}
          </p>
        </>
      }
      control={t(
        'apple.control',
        'Disconnect this bot in Connectors or revoke Full Access in System Settings.'
      )}
      review={t('apple.review', 'Review each change on your Mac before it is saved.')}
      status={
        ready ? (
          <NativeChatCardStatus tone="success">
            {t('components.native-chat.connectorOffer.connected', 'Connected')}
          </NativeChatCardStatus>
        ) : null
      }
      answering={!settings && !ready ? answer : undefined}
      action={canConnect && !ready ? { run: () => run('connect'), disabled: busy } : undefined}
    >
      {(settings || !canConnect || state === 'writeOnly') && (
        <p className="text-xs text-muted-foreground">{statusText(state, t)}</p>
      )}
      {(state === 'denied' || state === 'writeOnly') && (
        <button
          type="button"
          className="rounded-full bg-foreground/5 px-3 py-2 text-sm font-medium"
          disabled={busy}
          onClick={() => run('settings')}
        >
          {t('listeningCopilot.openSettings', 'Open System Settings')}
        </button>
      )}
      {status.granted && (
        <button
          type="button"
          disabled={busy}
          className="rounded-full bg-foreground/5 px-3 py-2 text-sm font-medium hover:bg-foreground/10"
          onClick={() => run('disconnect')}
        >
          {t('settings.contextConnectors.disconnect', 'Disconnect')}
        </button>
      )}
    </CompactConnectorCard>
  )
}
export function AppleConnectorSettings({ bot }: { bot: Bot }) {
  if (
    bot.hostId !== 'local' ||
    bot.shareViewer ||
    bot.shares?.length ||
    window.api?.platform?.get?.().platform !== 'darwin'
  ) {
    return null
  }
  return (
    <div className="flex flex-wrap gap-3 py-3">
      {APPLE_SOURCES.map((source) => (
        <AppleConnectorCard key={source} source={source} bot={bot} />
      ))}
    </div>
  )
}
