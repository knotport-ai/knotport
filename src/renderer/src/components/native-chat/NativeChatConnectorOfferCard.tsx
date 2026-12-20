import { isAppleSource } from '../../../../shared/bots/apple-events'
import { AppleConnectorCard } from './AppleConnectorCard'
// The Connect card a bot asks for with `knotport bot connectors --offer`: connects after consent, and reads
// Connected however the connector got added, with the action that adds access to it.
import { useTranslation } from 'react-i18next'
import { CompactConnectorCard } from './ConnectorConsentDialog'
import { NativeChatMcpOfferCard } from './NativeChatMcpOfferCard'
import { ConnectorOfferGroup } from './ConnectorOfferGroup'
import { BOTS_CONNECTOR_GROUP_RUNTIME_CAPABILITY } from '../../../../shared/bot-runtime-capabilities'
import { botHostTakes } from '../bots/bot-host-capability'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { useCardBot } from '@/lib/bot-catalog'
import { useBotGitHub } from '@/lib/bot-github-state'
import { slackTeamState, useBotSlack } from '@/lib/bot-slack-state'
import { connectorDescription } from '../bots/bot-connector-descriptions'
import { BotAppBrandLogo } from '../bots/apps/BotAppBrandLogo'
import { BOT_CONNECTORS, connectorAddAccessLabel, connectorAdded } from '../bots/bot-connectors'
import { useConnectorSetup } from '../bots/ConnectorSetupDialogs'
import { botLinearWorkspaces, botSlackApps, type Bot } from '../../../../shared/bot-types'
import type {
  ConnectorOffer,
  ConnectorOfferSource,
  LinkedOfferSource
} from '../../../../shared/bots/bot-connector-offer'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { NativeChatCardFrame, NativeChatCardStatus } from './NativeChatCardFrame'
import { useNativeChatOffer } from './NativeChatOfferActions'
import { NativeChatGoogleOfferCard } from './NativeChatGoogleOfferCard'
import { notReaching, ServerSignInOffer, SignInOffer } from './NativeChatSignInOffer'
import { KnotportCloudSignInLine, knotportCloudSignInReason } from '../bots/knotport-cloud-sign-in'
import { useKnotportCloudNeedsSignIn } from '../bots/knotport-cloud-signed-out'
import { BotConnectorsHostNotice, useServerNoticeState } from '../bots/BotConnectorsHostNotice'
import { useBotHostLabel } from '../bots/use-bot-host-label'
import { GhSignedOutLine, useGhSignedOutHost } from '../bots/github/GhSignedOutLine'

type OfferProps = {
  bot: Bot
  offer: ConnectorOffer & { source: LinkedOfferSource }
  messageId: string
  /** Why a connected source's events still don't reach the bot (its host's sign-in), and its fix. */
  pause?: React.ReactNode
}

/** The bot's workspaces or orgs for the source, by name, as far as they are known yet. */
function SlackOffer(props: OfferProps): React.JSX.Element {
  const view = useBotSlack(props.bot)
  const names = botSlackApps(props.bot).flatMap((app) => {
    const team = view.status === 'ready' ? slackTeamState(view.slack, app.teamId) : null
    return team?.state === 'installed' && team.teamName ? [team.teamName] : []
  })
  return <OfferCard {...props} names={names} />
}

function GitHubOffer(props: OfferProps): React.JSX.Element | null {
  const view = useBotGitHub(props.bot.hostId)
  const ghHost = useGhSignedOutHost(props.bot.hostId, view)
  if (view.status !== 'ready') {
    return null
  }
  const removed = props.bot.github?.removedInstallationIds ?? []
  const names = props.bot.github
    ? view.github.installations
        .filter((entry) => !removed.includes(entry.installationId))
        .map((entry) => entry.accountLogin)
    : []
  return (
    <OfferCard
      {...props}
      names={names}
      note={ghHost ? <GhSignedOutLine host={ghHost} /> : undefined}
    />
  )
}

// How the bot can work there without the connector: as its owner.
function offerFootnote(source: ConnectorOfferSource): string | null {
  switch (source) {
    case 'github':
      return translate(
        'components.native-chat.connectorOffer.githubAsYou',
        'It can also work in GitHub as you, through your gh login.'
      )
    case 'linear':
      return translate(
        'components.native-chat.connectorOffer.linearAsYou',
        'It can also work in Linear as you, through your own Linear sign-in in Knotport.'
      )
    case 'slack':
    case 'google':
      return null
  }
}

function OfferCard({
  bot,
  offer,
  messageId,
  names,
  pause,
  note
}: OfferProps & {
  names: readonly string[]
  /** In place of where it is connected, while something on its host keeps part of it from working. */
  note?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  useTranslation()
  const answering = useNativeChatOffer(bot.id, messageId)
  const setup = useConnectorSetup(bot)
  const connector = BOT_CONNECTORS.find((entry) => entry.id === offer.source)
  const wanted = offer.workspace?.toLowerCase()
  const connected = wanted
    ? names.some((name) => name.toLowerCase() === wanted)
    : connectorAdded(bot, offer.source)
  const label = connector?.label ?? offer.source
  // Connected, but its host's sign-in keeps the events away: never reads as done.
  const paused = connected && pause != null
  const footnote = offerFootnote(offer.source)
  const addsWorkspace = offer.workspace !== undefined && connectorAdded(bot, offer.source)
  const actionLabel = connected
    ? connectorAddAccessLabel(offer.source)
    : addsWorkspace
      ? offer.source === 'github'
        ? t('components.native-chat.connectorOffer.addOrg', 'Add org')
        : t('components.native-chat.connectorOffer.addWorkspace', 'Add workspace')
      : undefined
  return (
    <CompactConnectorCard
      botName={bot.name}
      service={label}
      detail={offer.workspace ?? (connected ? names.join(', ') : undefined)}
      icon={<BotAppBrandLogo app={connector ?? { id: offer.source }} size="lg" />}
      unlocks={
        <>
          {connectorDescription(offer.source)}
          {footnote && <p className="mt-1">{footnote}</p>}
        </>
      }
      status={
        paused ? (
          <NativeChatCardStatus tone="warning">
            {t('components.native-chat.connectorOffer.pausedStatus', 'Paused')}
          </NativeChatCardStatus>
        ) : connected ? (
          <NativeChatCardStatus tone="success">
            {t('components.native-chat.connectorOffer.connected', 'Connected')}
          </NativeChatCardStatus>
        ) : null
      }
      answering={connected ? undefined : answering}
      action={{
        ...(actionLabel ? { label: actionLabel } : {}),
        run: () => setup.start(offer.source, connected ? undefined : { workspace: offer.workspace })
      }}
    >
      {paused ? pause : connected ? note : null}
      {setup.dialogs}
    </CompactConnectorCard>
  )
}

/**
 * A server bot's connected source whose events don't reach it: the server's notice, or, when its link
 * to Knotport Cloud is down with no notice of its own (refused, or stopped while signed in), why.
 */
function ServerOffer(props: OfferProps): React.JSX.Element {
  const t = useTranslate()
  const host = useBotHostLabel(props.bot.hostId)
  const { state, connector } = useServerNoticeState(props.bot.hostId, props.bot)
  // An older server's update notice doesn't mean its events stopped.
  const noticed = state !== null && state.kind !== 'update-needed'
  const linkDown = connector !== undefined && connector !== 'ok'
  const pause =
    host === null ? undefined : noticed ? (
      <BotConnectorsHostNotice bot={props.bot} />
    ) : linkDown ? (
      <p className="text-xs text-muted-foreground">{notReaching(props.bot.name, t)}</p>
    ) : undefined
  return <SourceOffer {...props} pause={pause} />
}

/** This computer's bot while it isn't signed in to Knotport Cloud: its events wait on this sign-in. */
function LocalOffer(
  props: OfferProps & { offer: { source: LinkedOfferSource } }
): React.JSX.Element {
  const needsSignIn = useKnotportCloudNeedsSignIn()
  return (
    <SourceOffer
      {...props}
      pause={
        needsSignIn ? (
          <KnotportCloudSignInLine text={knotportCloudSignInReason(props.offer.source)} />
        ) : undefined
      }
    />
  )
}

function SourceOffer(props: OfferProps): React.JSX.Element {
  switch (props.offer.source) {
    case 'slack':
      return <SlackOffer {...props} />
    case 'github':
      return <GitHubOffer {...props} />
    case 'linear':
      return (
        <OfferCard
          {...props}
          names={botLinearWorkspaces(props.bot).map((entry) => entry.workspaceName)}
        />
      )
  }
}

export function NativeChatConnectorOfferCard({
  offer,
  messageId,
  grouped = false,
  onMcpReady,
  fallback
}: {
  offer: ConnectorOffer
  messageId: string
  grouped?: boolean
  onMcpReady?: ((ready: boolean) => void) | undefined
  /** The host's line, for a bot this window doesn't list. */
  fallback: string
}): React.JSX.Element | null {
  // The bot on the host this chat runs on: ids are random per host, so another host's may match.
  const { bot } = useCardBot(offer.botId)
  if (!bot) {
    if (offer.source === 'github' && !offer.signIn) {
      return null
    }
    return <p className="text-sm text-chat-foreground-faint">{fallback}</p>
  }
  if (
    (offer.group || offer.source === 'mcp') &&
    !botHostTakes(bot, BOTS_CONNECTOR_GROUP_RUNTIME_CAPABILITY)
  ) {
    return <p>{fallback}</p>
  }

  if (offer.group) {
    return (
      <ConnectorOfferGroup
        bot={bot}
        group={offer.group}
        offer={offer}
        renderCard={(entry, report) => (
          <NativeChatConnectorOfferCard
            offer={entry}
            grouped
            onMcpReady={report}
            messageId={`${messageId}.${entry.source}`}
            fallback={fallback}
          />
        )}
        fallback={fallback}
      />
    )
  }
  if (isAppleSource(offer.source)) {
    return bot.hostId === 'local' && !bot.shareViewer && !bot.shares?.length ? (
      <AppleConnectorCard bot={bot} source={offer.source} messageId={messageId} />
    ) : (
      <p>{fallback}</p>
    )
  }
  if (offer.source === 'mcp') {
    return offer.serverId ? (
      <NativeChatMcpOfferCard
        bot={bot}
        serverId={offer.serverId}
        onReady={onMcpReady}
        fallback={fallback}
        messageId={messageId}
      />
    ) : (
      <p>{fallback}</p>
    )
  }
  if (offer.signIn || offer.source === 'webhook') {
    // Sign in here signs in only this desktop; another host's bot keeps the host's own line.
    return (
      <NativeChatCardFrame connector>
        {bot.hostId === LOCAL_EXECUTION_HOST_ID ? (
          <SignInOffer bot={bot} offer={offer} messageId={messageId} />
        ) : (
          <ServerSignInOffer bot={bot} offer={offer} messageId={messageId} fallback={fallback} />
        )}
      </NativeChatCardFrame>
    )
  }
  const source = offer.source
  // Google's events come from the host's own Google sign-in, not through Knotport Cloud.
  if (source === 'google') {
    return <NativeChatGoogleOfferCard bot={bot} messageId={messageId} grouped={grouped} />
  }
  const props = { bot, offer: { ...offer, source }, messageId }
  return bot.hostId === LOCAL_EXECUTION_HOST_ID ? (
    <LocalOffer {...props} />
  ) : (
    <ServerOffer {...props} />
  )
}
