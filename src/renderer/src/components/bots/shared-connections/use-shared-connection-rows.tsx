// Add apps' rows for what the whole computer shares: its accounts, and the MCP servers its agents already
// have. Connecting one from any bot connects it for all of them.
import { useMemo } from 'react'
import { ServerCog } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import {
  buildConnectorRows,
  connectorDisplayName
} from '../../settings/integrations/context-connector-rows'
import { useConnectionsLiveSync } from '../../settings/integrations/use-connections-live-sync'
import { useDiscoveredMcp } from '../../settings/integrations/use-discovered-mcp'
import { useHostConnections } from '../../settings/integrations/use-host-connections'
import {
  useSharedMcpServers,
  type SharedMcpServers
} from '../../settings/integrations/use-shared-mcp-servers'
import { mcpAgentLabel, mcpServerTitle } from '../../settings/mcp-servers/mcp-server-words'
import { useStableMcpTarget } from '../../settings/mcp-servers/use-mcp-servers'
import { BotAppBrandLogo } from '../apps/BotAppBrandLogo'
import { BotAppLogo, BotAppRow, BotAppRowButton } from '../apps/BotAppRow'
import { ManageButton } from '../apps/BotAppsRows'
import { sharedServices } from './bot-shared-access'

/** One Google sign-in holds its mail, calendar and files, and goes by its mail connector. */
const brandOf = (connectorId: string): string => (connectorId === 'gmail' ? 'google' : connectorId)

export type SharedConnectionOption = {
  key: string
  name: string
  line: string
  row: React.JSX.Element
}

export function useSharedConnectionRows(
  bot: Bot,
  { onSetUpGoogle, onManage }: { onSetUpGoogle: () => void; onManage: () => void }
): { rows: readonly SharedConnectionOption[]; mcp: SharedMcpServers; dialog: React.ReactNode } {
  const t = useTranslate()
  const target = useStableMcpTarget(botTarget(bot))
  const sharesHost = !bot.shareViewer
  const hostScope = useMemo(() => ({ target, available: sharesHost }), [target, sharesHost])
  useConnectionsLiveSync(hostScope)
  const host = useHostConnections(hostScope)
  const discovered = useDiscoveredMcp(hostScope)
  const mcp = useSharedMcpServers(target)
  if (!sharesHost) {
    return { rows: [], mcp: { ...mcp, servers: null }, dialog: null }
  }
  const add = (name: string, busy: boolean, label: string, onClick: () => void) => (
    <BotAppRowButton disabled={busy} aria-label={`${label} · ${name}`} onClick={onClick}>
      {label}
    </BotAppRowButton>
  )
  const accounts = sharedServices(
    buildConnectorRows(host.connections).map((row) =>
      row.kind === 'connected'
        ? { connectorId: String(row.connection.connectorId), connection: row.connection }
        : { connectorId: String(row.meta.id), connection: null }
    )
  ).map(({ connectorId, connections }): SharedConnectionOption => {
    const name = connectorDisplayName(connectorId)
    const connected = connections.length > 0
    const line = connected
      ? connections.map(({ accountLabel }) => accountLabel).join(', ')
      : t('bots.shared.notConnected', 'Not connected')
    const connecting = host.connectingConnectorId === connectorId
    return {
      key: `account:${connectorId}`,
      name,
      line,
      row: (
        <BotAppRow
          logo={<BotAppBrandLogo size="catalog" app={{ id: brandOf(connectorId) }} />}
          added={connected}
          name={name}
          line={line}
          action={
            connected ? (
              <ManageButton name={name} onClick={onManage} />
            ) : (
              add(
                name,
                connecting,
                connecting
                  ? t('settings.contextConnectors.connecting', 'Connecting…')
                  : t('settings.contextConnectors.connect', 'Connect'),
                // Google's own setup also makes the app a first sign-in needs.
                () => (connectorId === 'gmail' ? onSetUpGoogle() : host.connect(connectorId))
              )
            )
          }
        />
      )
    }
  })
  const found = (discovered.answer?.servers ?? [])
    .filter(({ shareable, targets }) => {
      const here = targets.find(({ kind, id }) => kind === 'bot' && id === bot.id)
      return shareable && here !== undefined && !here.shared && !here.blocked
    })
    .map((server): SharedConnectionOption => {
      const name = mcpServerTitle(server.name)
      const line = t('settings.connections.discovered.foundIn', 'Found in {{agents}}', {
        agents: server.agents.map(mcpAgentLabel).join(', ')
      })
      return {
        key: `found:${server.key}`,
        name,
        line,
        row: (
          <BotAppRow
            logo={<BotAppLogo plain size="catalog" icon={<ServerCog className="size-5" />} />}
            name={name}
            line={line}
            action={add(
              name,
              discovered.sharingKey === server.key,
              t('settings.connections.share.action', 'Share'),
              () => discovered.share(server.key, { kind: 'bot', id: bot.id }, true)
            )}
          />
        )
      }
    })
  return { rows: [...accounts, ...found], mcp, dialog: host.dialog }
}
