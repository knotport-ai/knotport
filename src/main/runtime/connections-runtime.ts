// Connects Settings › Connections to this host: its bots, its attached agents and the agents' files.
import type {
  AccountUsage,
  BotIdentities,
  DiscoveredMcpAnswer,
  McpShareTarget
} from '../../shared/connections/connection-views'
import { listedBotOwnTools, readBotToolServers } from '../bots/bot-tools-file'
import { botHomeFolder } from '../bots/bot-home'
import { accountUsage } from '../connections/account-usage'
import { botIdentities } from '../connections/bot-identities'
import {
  botCandidate,
  clientCandidate,
  discoveredAnswer,
  type DiscoveredServer,
  type ShareCandidate
} from '../connections/discovered-mcp-servers'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import { grantsOfBot } from '../context-adapters/connector-policy-store'
import { getContextAdapterRuntime } from '../context-adapters/context-adapter-runtime'
import { claudeCloudConnectors, liveHubYields } from '../mcp-hub/hub-collision-scan'
import { readAgentConfigText } from '../mcp-servers/agent-configs/agent-config-file-write'
import {
  agentMcpConfigLocations,
  MCP_CONFIG_AGENTS
} from '../mcp-servers/agent-configs/agent-mcp-config-locations'
import { parseAgentMcpConfigText } from '../mcp-servers/agent-configs/agent-mcp-config-read'
import { agentMcpServersWithDefinitions } from '../mcp-servers/agent-configs/agent-mcp-import'
import { agentOwnMcpConfig } from '../mcp-servers/agent-own-mcp-server-names'
import { mcpHostListFolder } from '../mcp-servers/mcp-host-list-folder'
import type { KnotportRuntimeService } from './knotport-runtime'
import { hubConfigContext } from './mcp-hub-runtime'
import { agentMcpImportHost } from './rpc/methods/mcp-servers-import'

export async function connectionsAccountUsage(
  runtime: KnotportRuntimeService
): Promise<AccountUsage[]> {
  const { indexDb, registry } = getContextAdapterRuntime()
  const [accounts, clients] = await Promise.all([
    registry.listConnections(),
    Promise.all(
      indexDb.externalClients.list().map(async (client) => ({
        client,
        yields: await liveHubYields(client, hubConfigContext(), null)
      }))
    )
  ])
  return accountUsage({
    accounts: accounts.map(({ connectorId, accountId }) => ({
      connectorId: String(connectorId),
      accountId
    })),
    bots: runtime.bots.list(),
    grantsOfBot,
    clients,
    grants: indexDb.grants
  })
}

export function connectionsBotIdentities(
  runtime: KnotportRuntimeService
): Promise<BotIdentities[]> {
  return Promise.all(
    runtime.bots.list().map(async (bot) => {
      const home = botHomeFolder(bot)
      const tools = await readBotToolServers(home)
        .then((servers) => listedBotOwnTools(servers, home))
        // A bot whose tools file can't be read still lists what its own record says.
        .catch(() => [])
      return { botId: bot.id, name: bot.name, identities: botIdentities(bot, tools) }
    })
  )
}

export const hostMcpServers = () => readBotToolServers(mcpHostListFolder())

export const discoveredServers = (runtime: KnotportRuntimeService): Promise<DiscoveredServer[]> =>
  agentMcpServersWithDefinitions(agentMcpImportHost(runtime))

export function shareCandidates(runtime: KnotportRuntimeService): Promise<ShareCandidate[]> {
  const { indexDb } = getContextAdapterRuntime()
  return Promise.all([
    ...indexDb.externalClients.list().map(async (client) => {
      const own = await agentOwnMcpConfig(client.agent, process.env, null)
      return clientCandidate(
        client,
        indexDb.grants.find(externalClientPrincipalKey(client.id), 'host_mcp'),
        own.names
      )
    }),
    ...runtime.bots.list().map(async (bot) => botCandidate(bot))
  ])
}

export async function shareCandidate(
  runtime: KnotportRuntimeService,
  target: Pick<McpShareTarget, 'kind' | 'id'>
): Promise<ShareCandidate | null> {
  const candidates = await shareCandidates(runtime)
  return candidates.find(({ kind, id }) => kind === target.kind && id === target.id) ?? null
}

/** Agents whose own MCP file is there but doesn't parse, so what they have isn't known. */
async function unreadableAgents(): Promise<string[]> {
  const context = hubConfigContext()
  const checked = await Promise.all(
    MCP_CONFIG_AGENTS.map(async (agent) => {
      const files = await agentMcpConfigLocations(agent, context)
      const broken = await Promise.all(
        files.map(async ({ path, format }) => {
          const text = await readAgentConfigText(path, { recoverHeld: false }).catch(() => null)
          return Boolean(text?.trim()) && parseAgentMcpConfigText(text ?? '', format) === null
        })
      )
      return broken.includes(true) ? [agent] : []
    })
  )
  return checked.flat()
}

export async function connectionsDiscoveredMcp(
  runtime: KnotportRuntimeService
): Promise<DiscoveredMcpAnswer> {
  const [found, hostServers, candidates, claudeCloud, unreadable] = await Promise.all([
    discoveredServers(runtime),
    hostMcpServers(),
    shareCandidates(runtime),
    claudeCloudConnectors(hubConfigContext()),
    unreadableAgents()
  ])
  return discoveredAnswer(found, hostServers, candidates, { claudeCloud, unreadable })
}
