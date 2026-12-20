import { useState } from 'react'
import { FolderClosed } from 'lucide-react'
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
  appleCapabilities,
  appleFolderStatus,
  isAppleReadOnly,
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
  const contacts = useAppleAccessRead(bot, 'apple-contacts', available)
  const folders = useAppleAccessRead(bot, 'selected-folders', available)
  const sources = [
    ['apple-calendar', calendar],
    ['apple-reminders', reminders],
    ['selected-folders', folders],
    ['apple-contacts', contacts]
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
  const readOnly = isAppleReadOnly(source)
  const folders = source === 'selected-folders' ? (status.folders ?? []) : undefined
  const canConnect =
    !failed && authorization !== 'denied' && authorization !== 'restricted' && !connected
  const run = (action: AppleAccessRequest['action'], folderId?: string): void => {
    if (busy) {
      return
    }
    setBusy(true)
    void readAppleAccess(bot, source, action, folderId)
      .then(() => {
        if (action === 'disconnect' && !readOnly) {
          openBotConnectorPage(null)
        }
      })
      .catch(() =>
        toast.error(t('apple.failed', 'Could not change access. Try again on your Mac.'))
      )
      .finally(() => setBusy(false))
  }
  const macPermission = folders
    ? appleFolderStatus(status, t)
    : authorization === 'writeOnly'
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

  const connect = canConnect ? (
    <DialogTrigger asChild disabled={busy}>
      <Button variant="outline" size="xs" className="justify-self-start">
        {t('connectorConsent.connect', 'Connect')}
      </Button>
    </DialogTrigger>
  ) : null
  const openSettings =
    authorization === 'denied' ? (
      <Button
        variant="outline"
        size="xs"
        className="justify-self-start"
        disabled={busy}
        onClick={() => run('settings')}
      >
        {t('bots.connector.apple.openSettings', 'Open System Settings')}
      </Button>
    ) : null

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <BotConnectorPageRow
        rowKey={rowKey}
        page={page}
        icon={<AppleIcon source={source} className="size-5 shrink-0" />}
        name={details.service}
        description={
          folders && !connected
            ? macPermission
            : connected || authorization === 'fullAccess'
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
        onOpen={connected || readOnly ? undefined : null}
        fix={
          failed
            ? { label: t('bots.google.retryRead', 'Try again'), onClick: retry }
            : !readOnly && authorization === 'denied'
              ? {
                  label: t('bots.connector.apple.openSettings', 'Open System Settings'),
                  onClick: () => run('settings'),
                  disabled: busy
                }
              : null
        }
        renderTrigger={
          canConnect && !readOnly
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
                  label: folders
                    ? t('apple.folderSelection', 'Folder selection')
                    : t('bots.connector.apple.macPermission', 'Mac permission'),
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
                {readOnly
                  ? t('apple.personalReadOnly', 'Personal · This Mac · Read only')
                  : t('bots.connector.apple.personal', 'Personal · This Mac · Ask before changes')}
              </p>
              {readOnly ? (
                <p className="text-xs leading-5 text-muted-foreground">
                  {appleCapabilities(source, t)}
                </p>
              ) : (
                <ConnectorFacts
                  rows={[
                    {
                      label:
                        source === 'apple-reminders'
                          ? t('bots.connector.apple.reminderLists', 'Reminder lists')
                          : t('bots.connector.apple.calendars', 'Calendars'),
                      value: appleCapabilities(source, t)
                    }
                  ]}
                />
              )}
              {folders?.length ? (
                <ul className="divide-y divide-settings-divider">
                  {folders.map((folder) => (
                    <li key={folder.id} className="flex min-h-10 items-center gap-2 py-1">
                      <FolderClosed aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <p className="text-xs font-medium">{folder.name}</p>
                        {!folder.available && (
                          <p className="text-xs text-muted-foreground">
                            {t('apple.folderMissing', 'Folder missing or inaccessible')}
                          </p>
                        )}
                      </div>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={busy}
                        aria-label={t('apple.removeNamedFolder', 'Remove {{folder}}', {
                          folder: folder.name
                        })}
                        onClick={() => run('removeFolder', folder.id)}
                      >
                        {t('apple.removeFolder', 'Remove')}
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {source === 'apple-contacts' && (
                <p className="text-xs leading-5 text-muted-foreground">
                  {t(
                    'apple.contactFields',
                    'Up to 25 results per search. Results can include names, organizations, job titles, email addresses, and phone numbers.'
                  )}
                </p>
              )}
            </>
          ),
          actions: (
            <>
              {folders && (
                <Button
                  variant="outline"
                  size="xs"
                  className="justify-self-start"
                  disabled={busy || failed}
                  onClick={() => run('addFolder')}
                >
                  {t('apple.addFolder', 'Add folder…')}
                </Button>
              )}
              {status.granted ? disconnect : connect}
              {openSettings}
              {(status.granted || folders) && (
                <p className="text-xs leading-5 text-muted-foreground">
                  {folders
                    ? t(
                        'apple.folderSession',
                        'Folder selections and bot access reset when the app restarts.'
                      )
                    : t(
                        'bots.connector.apple.sessionNote',
                        'Disconnecting this bot or restarting the app clears its session grant. macOS keeps the Mac permission.'
                      )}
                </p>
              )}
            </>
          )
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
