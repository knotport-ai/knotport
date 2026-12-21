// @protected-copy scope=file
import { useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import {
  appleReady,
  type AppleSource,
  type AppleAccessRequest
} from '../../../../shared/bots/apple-events'
import { CompactConnectorCard } from './ConnectorConsentDialog'
import { NativeChatCardStatus } from './NativeChatCardFrame'
import { useNativeChatOffer } from './NativeChatOfferActions'
import { readAppleAccess, useAppleAccess } from './apple-access'

import {
  appleConsentDetails,
  appleFolderStatus,
  appleStatusText
} from './apple-connector-presentation'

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
  return (
    <CompactConnectorCard
      {...appleConsentDetails(source, t)}
      botName={bot.name}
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
        <p className="text-xs text-muted-foreground">
          {source === 'selected-folders' && state !== 'unsupported'
            ? appleFolderStatus(status, t)
            : appleStatusText(state, t)}
        </p>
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
