import { useState } from 'react'
import { toast } from 'sonner'
import {
  appleReady,
  type AppleAccessRequest,
  type AppleSource,
  type AppleStatus
} from '../../../../../shared/bots/apple-events'
import type { Bot } from '../../../../../shared/bot-types'
import { BotConnectorPageRow } from '../BotConnectorPageRow'
import { readAppleAccess, useAppleAccessRead } from '../../native-chat/apple-access'
import {
  AppleIcon,
  appleConsentDetails,
  appleStatusText
} from '../../native-chat/apple-connector-presentation'
import { ConnectorConsentDialog } from '../../native-chat/ConnectorConsentDialog'
import { Dialog, DialogTrigger } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ConnectorFacts } from '../BotConnectorManagement'
import { openBotConnectorPage } from '../bot-connector-page'

type AppleConnectorEntry = {
  kind: 'apple'
  key: AppleSource
  status: AppleStatus | null
  failed: boolean
  retry: () => void
}

export function useAppleConnectorEntries(bot: Bot, enabled: boolean): AppleConnectorEntry[] {
  const available =
    enabled &&
    bot.hostId === 'local' &&
    !bot.shareViewer &&
    !bot.shares?.length &&
    window.api?.platform?.get?.().platform === 'darwin'
  const calendar = useAppleAccessRead(bot, 'apple-calendar', available)
  const reminders = useAppleAccessRead(bot, 'apple-reminders', available)
  const sources = [
    ['apple-calendar', calendar],
    ['apple-reminders', reminders]
  ] as const
  return sources.flatMap(([key, read]) =>
    read.failed || (read.status && read.status.authorization !== 'unsupported')
      ? [{ kind: 'apple', key, ...read }]
      : []
  )
}

export function BotAppleConnectorRow({
  bot,
  entry,
  rowKey,
  page
}: {
  bot: Bot
  entry: AppleConnectorEntry
  rowKey: string
  page: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const { key: source, status, failed, retry } = entry
  const details = appleConsentDetails(source, t)
  if (!status) {
    return (
      <BotConnectorPageRow
        rowKey={rowKey}
        page={page}
        icon={<AppleIcon source={source} className="size-5 shrink-0" />}
        name={details.service}
        description={t('bots.connector.apple.statusFailed', 'Could not check Mac permission')}
        status={{
          label: t('bots.connector.mcp.healthUnknown', 'Health unconfirmed'),
          tone: 'attention',
          listOnly: true
        }}
        fix={{ label: t('bots.google.retryRead', 'Try again'), onClick: retry }}
        detail={{
          status: {
            label: t('bots.connector.apple.statusFailed', 'Could not check Mac permission'),
            tone: 'attention'
          }
        }}
      >
        {null}
      </BotConnectorPageRow>
    )
  }
  const { authorization } = status
  const connected = appleReady(status)
  const canConnect =
    !failed && authorization !== 'denied' && authorization !== 'restricted' && !connected
  const run = (action: AppleAccessRequest['action']): void => {
    if (busy) {
      return
    }
    setBusy(true)
    void readAppleAccess(bot, source, action)
      .then(() => {
        if (action === 'disconnect') {
          openBotConnectorPage(null)
        }
      })
      .catch(() =>
        toast.error(t('apple.failed', 'Could not change access. Try again on your Mac.'))
      )
      .finally(() => setBusy(false))
  }
  const macPermission =
    authorization === 'writeOnly'
      ? t('bots.connector.apple.writeOnly', 'Write only')
      : appleStatusText(authorization, t)
  const botAccess = status.granted
    ? t('bots.connector.apple.granted', 'Connected for this session')
    : t('bots.connector.apple.notGranted', 'Not granted')
  const writeOnlyNote =
    source === 'apple-reminders'
      ? t('bots.connector.apple.remindersWriteOnly', 'Write-only access cannot read reminders.')
      : t('apple.writeOnly', 'Write-only access cannot read events.')
  const disconnect = (
    <Button
      variant="ghost-destructive"
      size="xs"
      className="-ml-1.5 justify-self-start"
      disabled={busy}
      onClick={() => run('disconnect')}
    >
      {t('bots.connector.management.disconnectBot', 'Disconnect this bot')}
    </Button>
  )

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <BotConnectorPageRow
        rowKey={rowKey}
        page={page}
        icon={<AppleIcon source={source} className="size-5 shrink-0" />}
        name={details.service}
        description={
          connected || authorization === 'fullAccess'
            ? botAccess
            : authorization === 'writeOnly'
              ? writeOnlyNote
              : macPermission
        }
        status={
          failed
            ? {
                label: t('bots.connector.apple.statusFailed', 'Could not check Mac permission'),
                tone: 'warning'
              }
            : null
        }
        onOpen={connected ? undefined : null}
        fix={
          failed
            ? { label: t('bots.google.retryRead', 'Try again'), onClick: retry }
            : authorization === 'denied'
              ? {
                  label: t('bots.connector.apple.openSettings', 'Open System Settings'),
                  onClick: () => run('settings'),
                  disabled: busy
                }
              : null
        }
        renderTrigger={
          canConnect
            ? (button) => (
                <DialogTrigger asChild disabled={busy}>
                  {button}
                </DialogTrigger>
              )
            : undefined
        }
        detail={{
          status: connected ? undefined : { label: botAccess, tone: 'neutral' },
          connection: (
            <ConnectorFacts
              rows={[
                {
                  label: t('bots.connector.apple.macPermission', 'Mac permission'),
                  value:
                    authorization === 'writeOnly' ? (
                      <>
                        {macPermission}
                        <br />
                        {writeOnlyNote}
                      </>
                    ) : (
                      macPermission
                    )
                },
                { label: t('bots.contextAccess.botAccess', 'Bot access'), value: botAccess }
              ]}
            />
          ),
          access: (
            <>
              <p className="text-xs font-medium">
                {t('bots.connector.apple.personal', 'Personal · This Mac · Ask before changes')}
              </p>
              <ConnectorFacts
                rows={[
                  {
                    label:
                      source === 'apple-reminders'
                        ? t('bots.connector.apple.reminderLists', 'Reminder lists')
                        : t('bots.connector.apple.calendars', 'Calendars'),
                    value:
                      source === 'apple-reminders'
                        ? t(
                            'apple.tasks',
                            'Read reminders and create, edit or complete reminders you approve.'
                          )
                        : t('apple.events', 'Read events and create or update events you approve.')
                  }
                ]}
              />
            </>
          ),
          actions: status.granted ? (
            <>
              {disconnect}
              <p className="text-xs leading-5 text-muted-foreground">
                {t(
                  'bots.connector.apple.sessionNote',
                  'Disconnecting this bot or restarting the app clears its session grant. macOS keeps the Mac permission.'
                )}
              </p>
            </>
          ) : canConnect ? (
            <DialogTrigger asChild disabled={busy}>
              <Button variant="outline" size="xs" className="justify-self-start">
                {t('connectorConsent.connect', 'Connect')}
              </Button>
            </DialogTrigger>
          ) : null
        }}
      >
        {null}
      </BotConnectorPageRow>
      {canConnect && (
        <ConnectorConsentDialog
          {...details}
          botName={bot.name}
          onContinue={() => {
            setOpen(false)
            run('connect')
          }}
        />
      )}
    </Dialog>
  )
}
