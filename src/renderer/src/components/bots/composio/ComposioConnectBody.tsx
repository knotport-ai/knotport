import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { NativeChatCardFrame } from '../../native-chat/NativeChatCardFrame'
import { CompactConnectorCard } from '../../native-chat/ConnectorConsentDialog'
import type { Bot } from '../../../../../shared/bot-types'
import {
  COMPOSIO_PAGES,
  type ComposioAppSignIn
} from '../../../../../shared/composio/composio-apps'
import { ComposioAppLogo } from './ComposioAppLogo'
import { openComposioPage, cancelComposioConnect } from './composio-client'
export function ComposioConnectBody({
  step,
  bot,
  app,
  connected,
  pending,
  keyMissing,
  busy,
  error,
  signIn,
  onConnect
}: {
  bot: Bot
  step: string | null
  app: { slug: string; name: string }
  connected: boolean
  pending: { url: string } | undefined
  keyMissing: boolean
  busy: boolean
  error: string | null
  signIn: ComposioAppSignIn | null
  onConnect: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const note =
    signIn === 'key'
      ? t(
          'bots.composio.card.connectKeyNote',
          'Opens Composio to enter your {{app}} API key. Composio keeps it, not Knotport.',
          { app: app.name }
        )
      : t(
          'bots.composio.card.connectNote',
          'Opens {{app}}’s sign-in from Composio in your browser. Composio keeps this sign-in, not Knotport.',
          { app: app.name }
        )
  if (!connected && !pending && !keyMissing) {
    return (
      <CompactConnectorCard
        service={app.name}
        botName={bot.name}
        detail={[t('bots.composio.card.heading', 'Composio'), step].filter(Boolean).join(' · ')}
        icon={<ComposioAppLogo slug={app.slug} size="lg" />}
        unlocks={note}
        control={t('connectorConsent.tools', 'Manage app access anytime in the bot’s Tools.')}
        action={{ run: onConnect, disabled: busy }}
      >
        {error && (
          <>
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => openComposioPage(COMPOSIO_PAGES.authConfigs)}
            >
              {t('bots.composio.setUpSteps.openAuthConfigs', 'Open Auth Configs')}
              <ExternalLink />
            </Button>
          </>
        )}
      </CompactConnectorCard>
    )
  }
  return (
    <NativeChatCardFrame
      connector
      avatar={<ComposioAppLogo slug={app.slug} size="sm" />}
      heading={t('bots.composio.card.heading', 'Composio')}
      trailing={step}
    >
      <div className="text-sm font-medium">{app.name}</div>
      <p className="text-xs text-muted-foreground">
        {connected
          ? t('components.native-chat.connectorOffer.connected', 'Connected')
          : pending
            ? t('bots.composio.connecting', 'Waiting for you to finish signing in, in your browser')
            : note}
      </p>
      {error ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {connected ? null : pending ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Button size="xs" variant="outline" onClick={() => openComposioPage(pending.url)}>
            {t('bots.composio.openAgain', 'Open again')}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void cancelComposioConnect(bot, app.slug)}
          >
            {t('bots.composio.cancel', 'Cancel')}
          </Button>
        </div>
      ) : keyMissing ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {t('bots.composio.card.keyFirst', 'Add your Composio key first.')}
        </p>
      ) : null}
    </NativeChatCardFrame>
  )
}
