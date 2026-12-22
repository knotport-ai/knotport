// The MCP servers the agents on this computer already have, and which other agents and bots reach
// each one through Knotport. The agents' files are only read: sharing copies a server into Knotport's
// own list and names it in a grant.
import type { BotToolServer } from '../../shared/bot-tools'
import { botMcpServers, type BotMcpServerFields } from '../../shared/bots/bot-mcp-servers'
import type {
  DiscoveredLocalMcp,
  DiscoveredMcpAnswer,
  McpShareTarget
} from '../../shared/connections/connection-views'
import { mcpServerSafeDetail } from '../../shared/connections/mcp-server-safe-detail'
import type { ConnectorGrant } from '../context-adapters/connector-grant-row'
import type { AgentMcpServerRow } from '../mcp-servers/agent-configs/agent-mcp-import'
import type { ExternalClient } from '../mcp-hub/external-client-store'

export type DiscoveredServer = { row: AgentMcpServerRow; server: BotToolServer }

/** A bot or an attached agent that a server can be shared with. */
export type ShareCandidate = Omit<McpShareTarget, 'shared' | 'blocked'> & {
  /** Names of Knotport's servers it reaches; `'all'` for every one, now and later. */
  reaches: 'all' | readonly string[]
  /** With `'all'`, the servers turned off for it. */
  except?: readonly string[]
  /** Names of servers it loads by itself. */
  ownNames: readonly string[]
}

export const clientCandidate = (
  client: Pick<ExternalClient, 'id' | 'label' | 'agent'>,
  grant: Pick<ConnectorGrant, 'mode' | 'scope'> | null,
  ownNames: readonly string[]
): ShareCandidate => ({
  kind: 'client',
  id: client.id,
  label: client.label,
  agent: client.agent,
  reaches: !grant || grant.mode === 'off' ? [] : (grant.scope.mcpServers ?? 'all'),
  ownNames
})

export function botCandidate(
  bot: { id: string; name: string } & BotMcpServerFields
): ShareCandidate {
  const servers = botMcpServers(bot)
  return {
    kind: 'bot',
    id: bot.id,
    label: bot.name,
    reaches: servers.kind === 'all' ? 'all' : servers.kind === 'some' ? servers.servers : [],
    ...(servers.kind === 'all' ? { except: servers.except } : {}),
    ownNames: []
  }
}

const sameProgram = (left: BotToolServer, right: BotToolServer): boolean =>
  'url' in left
    ? 'url' in right && left.url === right.url
    : !('url' in right) &&
      left.command === right.command &&
      JSON.stringify(left.args) === JSON.stringify(right.args)

/** Knotport's copy of an agent's server. Its saved values moved out of the list, so they can't be
 *  compared; the name tells apart two that differ only there. */
export function hostCopyOf(
  server: BotToolServer,
  hostServers: readonly BotToolServer[]
): BotToolServer | undefined {
  const copies = hostServers.filter((candidate) => sameProgram(server, candidate))
  return (
    copies.find(({ name }) => name === server.name) ??
    copies.find(
      ({ name }) =>
        name.startsWith(`${server.name}-`) && /^\d+$/.test(name.slice(server.name.length + 1))
    )
  )
}

export function discoveredRow(
  { row, server }: DiscoveredServer,
  hostServers: readonly BotToolServer[],
  candidates: readonly ShareCandidate[]
): DiscoveredLocalMcp {
  const copy = hostCopyOf(server, hostServers)
  return {
    key: row.key,
    name: row.name,
    detail: mcpServerSafeDetail(server),
    transport: row.transport,
    agents: row.agents,
    projectNames: row.projectNames,
    shareable: row.movable,
    targets: candidates.map(({ reaches, except, ownNames, ...target }): McpShareTarget => {
      const shared =
        copy !== undefined &&
        (reaches === 'all' ? !except?.includes(copy.name) : reaches.includes(copy.name))
      const own = ownNames.includes(row.name) || (target.agent && row.agents.includes(target.agent))
      // An attached agent isn't in one of Knotport's workspaces, so a folder's server never reaches it.
      const folder = target.kind === 'client' && row.projectNames.length > 0
      return {
        ...target,
        shared: shared && !own,
        ...(own ? { blocked: 'own' as const } : folder ? { blocked: 'folder' as const } : {})
      }
    })
  }
}

/** The names a target reaches once `name` is shared with it, or no longer is. */
export function reachAfter(
  reaches: ShareCandidate['reaches'],
  name: string,
  on: boolean,
  hostServers: readonly BotToolServer[]
): readonly string[] {
  // Taking one from "every server" leaves it the rest by name.
  const names = reaches === 'all' ? hostServers.map((server) => server.name) : reaches
  const others = names.filter((candidate) => candidate !== name)
  return on ? [...others, name] : others
}

export function discoveredAnswer(
  found: readonly DiscoveredServer[],
  hostServers: readonly BotToolServer[],
  candidates: readonly ShareCandidate[],
  rest: Pick<DiscoveredMcpAnswer, 'claudeCloud' | 'unreadable'>
): DiscoveredMcpAnswer {
  return {
    servers: found.map((server) => discoveredRow(server, hostServers, candidates)),
    ...rest
  }
}
