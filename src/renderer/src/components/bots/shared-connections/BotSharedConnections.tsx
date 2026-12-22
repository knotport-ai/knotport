// A bot's view of what this computer shares with every bot: the same accounts and MCP servers as
// Settings › Connections, with this bot's own access to each. Connecting one here connects it for all.
import { useMemo } from 'react'
import { BotToolLogo } from '@/components/bots/apps/BotToolAppRow'
import { BotLogoBare } from '@/components/bots/apps/BotAppRow'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget } from '@/lib/bot-hosts'
import type { McpServerView } from '@/runtime/mcp-servers/mcp-servers-client'
import { isAppleSource, type AppleSource } from '../../../../../shared/bots/apple-events'
import type { Bot } from '../../../../../shared/bot-types'
import { botTakesMcpServer } from '../../../../../shared/bots/bot-mcp-servers'
import { buildConnectorRows } from '../../settings/integrations/context-connector-rows'
import { useSharedMcpServerDialogs } from '../../settings/integrations/SharedMcpServerDialogs'
import { useAccountUsage } from '../../settings/integrations/use-account-usage'
import { useConnectionsLiveSync } from '../../settings/integrations/use-connections-live-sync'
import { useHostConnections } from '../../settings/integrations/use-host-connections'
import { useSharedMcpServers } from '../../settings/integrations/use-shared-mcp-servers'
import {
  mcpServerKeptFromBot,
  mcpServerLine,
  mcpServerNeedsSignIn,
  mcpServerTitle
} from '../../settings/mcp-servers/mcp-server-words'
import { useStableMcpTarget } from '../../settings/mcp-servers/use-mcp-servers'
import { openConnectionsSettings } from '../../settings/navigation/open-connections-settings'
import { botConnectorRowKey } from '../bot-connector-page'
import { sharedServices } from './bot-shared-access'
import { SharedAccountRow } from './SharedAccountRow'
import { SharedConnectionRow } from './SharedConnectionRow'

/** What this computer shares, as one bot's Connectors tab reads it. */
export function useBotSharedConnections(bot: Bot, available: boolean) {
  const target = useStableMcpTarget(botTarget(bot))
  const hostScope = useMemo(() => ({ target, available }), [target, available])
  useConnectionsLiveSync(hostScope)
  const host = useHostConnections(hostScope)
  const usage = useAccountUsage(hostScope)
  const mcp = useSharedMcpServers(target)
  const dialogs = useSharedMcpServerDialogs({ target, servers: mcp.servers })
  // Folders are picked for one bot, so they stay with it.
  const apple: AppleSource[] = usage.usage.flatMap(({ connectorId }) =>
    isAppleSource(connectorId) && connectorId !== 'selected-folders' ? [connectorId] : []
  )
  return { target, host, usage, mcp, dialogs, apple }
}

export type BotSharedConnectionsState = ReturnType<typeof useBotSharedConnections>

function SharedMcpRow({
  bot,
  server,
  shared,
  disabled
}: {
  bot: Bot
  server: McpServerView
  shared: BotSharedConnectionsState
  disabled: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const title = mcpServerTitle(server.name)
  const kept = mcpServerKeptFromBot(server, bot, t)
  const pending = shared.mcp.isPending(bot, server)
  return (
    <SharedConnectionRow
      icon={
        <BotLogoBare.Provider value={true}>
          <BotToolLogo name={server.name} detail={server.detail} />
        </BotLogoBare.Provider>
      }
      name={title}
      detail={kept ?? <span className="block truncate">{mcpServerLine(server)}</span>}
      access={
        <>
          {mcpServerNeedsSignIn(server) ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={disabled}
              onClick={() => shared.dialogs.signIn(server)}
            >
              {t('settings.connections.shared.signIn', 'Sign in')}
            </Button>
          ) : null}
          <Switch
            checked={kept === null && botTakesMcpServer(bot, server.name)}
            disabled={disabled || pending || kept !== null}
            pending={pending ? 'saving' : undefined}
            aria-label={t('settings.connections.shared.serverForBot', '{{server}} for {{bot}}', {
              server: title,
              bot: bot.name
            })}
            onCheckedChange={(on) => void shared.mcp.setForBot(bot, server, on)}
          />
        </>
      }
    />
  )
}

export function BotSharedConnections({
  bot,
  shared,
  disabled,
  heading,
  googleHasPage
}: {
  bot: Bot
  shared: BotSharedConnectionsState
  disabled: boolean
  /** The list's own style for a group's heading. */
  heading: string
  googleHasPage: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { host, usage, mcp, apple } = shared
  const services = sharedServices([
    ...buildConnectorRows(host.connections).map((row) =>
      row.kind === 'connected'
        ? { connectorId: String(row.connection.connectorId), connection: row.connection }
        : { connectorId: String(row.meta.id), connection: null }
    ),
    ...apple.map((connectorId) => ({ connectorId, connection: null }))
    // An offline host can't say who is signed in, so nothing reads as not connected.
  ]).filter(
    ({ connectorId, connections }) =>
      !disabled || connections.length > 0 || isAppleSource(connectorId)
  )
  const pageOf = (connectorId: string): string | undefined =>
    isAppleSource(connectorId)
      ? botConnectorRowKey(bot, connectorId)
      : connectorId === 'gmail' && googleHasPage
        ? botConnectorRowKey(bot, 'google')
        : undefined
  const asked = bot.members.length > 0 || (bot.shares?.length ?? 0) > 0
  return (
    <section aria-label={t('bots.shared.heading', 'Shared with every bot')}>
      <div className={`${heading} flex items-center justify-between gap-2`}>
        <h4>{t('bots.shared.heading', 'Shared with every bot')}</h4>
        <Button
          type="button"
          variant="link-muted"
          size="inlineText"
          onClick={() => openConnectionsSettings(shared.target)}
        >
          {t('bots.shared.allBots', 'See all bots')}
        </Button>
      </div>
      <p className="mx-2 pt-2 text-xs leading-4 text-badge-neutral">
        {t(
          'bots.shared.note',
          'Connect once and every bot can use it. What you change here is only for {{name}}.',
          { name: bot.name }
        )}
        {asked
          ? ` ${t(
              'bots.shared.othersCanAsk',
              'Others can ask {{name}}, so Google, this Mac’s data and MCP servers start off.',
              { name: bot.name }
            )}`
          : null}
      </p>
      <ul role="list">
        {services.map((service) => (
          <SharedAccountRow
            key={service.connectorId}
            bot={bot}
            service={service}
            host={host}
            usage={usage}
            disabled={disabled}
            pageRowKey={pageOf(service.connectorId)}
          />
        ))}
        {mcp.servers?.map((server) => (
          <SharedMcpRow
            key={server.id}
            bot={bot}
            server={server}
            shared={shared}
            disabled={disabled}
          />
        ))}
      </ul>
    </section>
  )
}
