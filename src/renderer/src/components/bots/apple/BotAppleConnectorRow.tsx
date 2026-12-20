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
import { readAppleAccess, useAppleAccess } from '../../native-chat/apple-access'
import {
  AppleIcon,
  appleConsentDetails,
  appleStatusText
} from '../../native-chat/apple-connector-presentation'
import { ConnectorConsentDialog } from '../../native-chat/ConnectorConsentDialog'
import { Dialog, DialogTrigger } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'

type AppleConnectorEntry = { kind: 'apple'; key: AppleSource; status: AppleStatus }

export function useAppleConnectorEntries(bot: Bot, enabled: boolean): AppleConnectorEntry[] {
  const available =
    enabled &&
    bot.hostId === 'local' &&
    !bot.shareViewer &&
    !bot.shares?.length &&
    window.api?.platform?.get?.().platform === 'darwin'
  const calendar = useAppleAccess(bot, 'apple-calendar', available)
  const reminders = useAppleAccess(bot, 'apple-reminders', available)
  const sources = [
    ['apple-calendar', calendar],
    ['apple-reminders', reminders]
  ] as const
  return sources.flatMap(([key, status]) =>
    status && status.authorization !== 'unsupported' ? [{ kind: 'apple', key, status }] : []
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
  const { key: source, status } = entry
  const { authorization } = status
  const connected = appleReady(status)
  const canConnect = authorization !== 'denied' && authorization !== 'restricted' && !connected
  const details = appleConsentDetails(source, t)
  const run = (action: AppleAccessRequest['action']): void => {
    if (busy) {
      return
    }
    setBusy(true)
    void readAppleAccess(bot, source, action)
      .catch(() =>
        toast.error(t('apple.failed', 'Could not change access. Try again on your Mac.'))
      )
      .finally(() => setBusy(false))
  }
  const description =
    authorization === 'fullAccess' && !connected
      ? t('bots.contextAccess.status.disconnected', 'Disconnected')
      : appleStatusText(authorization, t)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <BotConnectorPageRow
        rowKey={rowKey}
        page={page}
        icon={null}
        logo={<AppleIcon source={source} className="size-5 shrink-0" />}
        name={details.service}
        description={description}
        status={null}
        onOpen={connected ? undefined : authorization === 'denied' ? () => run('settings') : null}
        renderTrigger={
          canConnect
            ? (button) => (
                <DialogTrigger asChild disabled={busy}>
                  {button}
                </DialogTrigger>
              )
            : undefined
        }
        trailing={
          status.granted && (!connected || page === rowKey) ? (
            <Button
              variant="ghost"
              size="xs"
              className="relative"
              disabled={busy}
              onClick={() => run('disconnect')}
            >
              {t('settings.contextConnectors.disconnect', 'Disconnect')}
            </Button>
          ) : undefined
        }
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
