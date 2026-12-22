import { LoaderCircle } from 'lucide-react'
import { AppleIcon } from '@/components/native-chat/apple-connector-presentation'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { isAppleSource } from '../../../../../shared/bots/apple-events'
import type { Bot } from '../../../../../shared/bot-types'
import type { ConnectionPrincipal } from '../../../../../shared/connections/connection-views'
import type { BotConnectorPermissionMode } from '../../../../../shared/context-adapters/types'
import { IntegrationIconBadge } from '../../integrations/presentation/IntegrationIconBadge'
import {
  connectionServiceName,
  googleServiceName,
  refusedModes
} from '../../settings/integrations/connection-names'
import { usageNote } from '../../settings/integrations/connections-usage-rows'
import { connectorDisplayName } from '../../settings/integrations/context-connector-rows'
import { useGitHubAccess } from '../../settings/integrations/GitHubAccess'
import { accessKey, type AccountUsageState } from '../../settings/integrations/use-account-usage'
import type { HostConnections } from '../../settings/integrations/use-host-connections'
import { openBotConnectorPage } from '../bot-connector-page'
import { BotContextPermissionMenu } from '../context-access/BotContextPermissionMenu'
import { botAccessLine, type SharedService } from './bot-shared-access'
import { SharedConnectionRow } from './SharedConnectionRow'

/** A service this computer is signed in to, or can be: what this bot may do there, set in place. */
export function SharedAccountRow({
  bot,
  service: { connectorId, connections },
  host,
  usage,
  disabled,
  pageRowKey
}: {
  bot: Bot
  service: SharedService
  host: Pick<HostConnections, 'connect' | 'connectingConnectorId'>
  usage: AccountUsageState
  disabled: boolean
  /** The service's own page for this bot, where it has one (Google's accounts, a Mac source). */
  pageRowKey?: string
}): React.JSX.Element {
  const t = useTranslate()
  const apple = isAppleSource(connectorId)
  const line = botAccessLine(usage.usage, bot, connectorId)
  const { principal, cells } = line
  const isPending = (service: string): boolean =>
    usage.pending.has(accessKey({ principal, connectorId: service }))
  const set = (
    service: string,
    mode: BotConnectorPermissionMode,
    allowedRepos?: readonly string[]
  ) =>
    void usage.change({
      principal,
      connectorId: service,
      mode,
      ...(allowedRepos ? { allowedRepos } : {})
    })
  const github = useGitHubAccess({
    name: bot.name,
    grant: connectorId === 'github' ? (cells[0]?.access ?? null) : null,
    saving: isPending('github'),
    onChange: (mode, allowedRepos) => set('github', mode, allowedRepos)
  })
  const name = apple ? connectionServiceName(connectorId, t) : connectorDisplayName(connectorId)
  const signedIn = apple || connections.length > 0
  const broken = connections.find(({ status }) => status === 'needs_reauth')
  const connecting = host.connectingConnectorId === connectorId
  const menu = (service: string, access: ConnectionPrincipal | null): React.JSX.Element => (
    <BotContextPermissionMenu
      quiet
      connectorName={apple ? name : connectionServiceName(service, t)}
      value={access?.mode ?? 'off'}
      refused={refusedModes(service, 'bot', t)}
      disabled={disabled}
      saving={isPending(service)}
      onChange={(mode) => (service === 'github' ? github.pick(mode) : set(service, mode))}
    />
  )
  const connect = (label: string): React.JSX.Element => (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      // Ends its text on the row's edge; with an icon the button has 2px less padding.
      className={connecting ? '-mr-1.5' : '-mr-2'}
      disabled={disabled || connecting}
      aria-label={`${label} · ${name}`}
      onClick={() => host.connect(connectorId)}
    >
      {connecting ? <LoaderCircle className="animate-spin" /> : null}
      {label}
    </Button>
  )
  const note = signedIn ? usageNote(line, connections.length, false, t) : null
  const [only] = cells
  const wide = signedIn && cells.length > 1
  return (
    <SharedConnectionRow
      icon={
        apple ? (
          <AppleIcon source={connectorId} className="size-5 shrink-0" />
        ) : (
          <IntegrationIconBadge bare id={connectorId} />
        )
      }
      name={name}
      detail={
        <>
          {apple
            ? t('settings.connections.apple.thisMac', 'On this Mac')
            : signedIn
              ? connections.map(({ accountId, accountLabel }) => (
                  <span key={accountId} className={connections.length > 1 ? 'block' : undefined}>
                    {accountLabel}
                  </span>
                ))
              : t('bots.shared.notConnected', 'Not connected')}
          {note ? (
            connections.length > 1 ? (
              <span className="block">{note}</span>
            ) : (
              <>
                {' · '}
                <span>{note}</span>
              </>
            )
          ) : null}
          {pageRowKey && signedIn ? (
            <Button
              type="button"
              variant="link-muted"
              size="inlineText"
              className="flex"
              disabled={disabled}
              aria-label={t('bots.connectors.manageNamed', 'Manage {{name}}', { name })}
              onClick={() => openBotConnectorPage(pageRowKey)}
            >
              {t('bots.connectors.manage', 'Manage')}
            </Button>
          ) : null}
        </>
      }
      problem={connections.find(({ lastError }) => lastError)?.lastError}
      access={
        <>
          {signedIn ? null : connect(t('settings.contextConnectors.connect', 'Connect'))}
          {broken ? connect(t('bots.google.reconnect', 'Reconnect')) : null}
          {signedIn && !wide && only ? menu(only.connectorId, only.access) : null}
        </>
      }
    >
      {wide ? (
        <ul role="list">
          {cells.map(({ connectorId: service, access }) => (
            <li key={service} className="flex min-h-8 items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{googleServiceName(service, t)}</span>
              {menu(service, access)}
            </li>
          ))}
        </ul>
      ) : null}
      {signedIn ? (
        <>
          {github.limit}
          {github.field}
        </>
      ) : null}
    </SharedConnectionRow>
  )
}
