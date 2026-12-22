// Which hub groups an agent already reaches by itself, read from its own config files and never
// written. It runs at every tools/list, so a file is read again only once it has changed.
import { stat } from 'node:fs/promises'
import type { HubYields } from '../../shared/mcp-hub/hub-clients'
import { hubCollisions } from '../../shared/mcp-hub/hub-collision-rules'
import { hubGroupHasTools } from '../../shared/mcp-hub/hub-tool-catalog'
import { HUB_TOOL_GROUPS } from '../../shared/mcp-hub/hub-tool-groups'
import { readUserClaudeConfigDir } from '../claude-accounts/profiles/claude-profile-paths'
import { readAgentConfigText } from '../mcp-servers/agent-configs/agent-config-file-write'
import {
  agentMcpConfigLocations,
  claudeGlobalConfigFile,
  MCP_CONFIG_AGENTS,
  type AgentMcpConfigContext,
  type McpConfigAgent
} from '../mcp-servers/agent-configs/agent-mcp-config-locations'
import { parseAgentMcpConfigText } from '../mcp-servers/agent-configs/agent-mcp-config-read'
import { agentOwnMcpConfig } from '../mcp-servers/agent-own-mcp-server-names'
import type { ExternalClient } from './external-client-store'

/** Folders an agent is opened in, times agents. */
const MAX_SCANS = 64

export type HubCollisions = ReturnType<typeof hubCollisions>

const scans = new Map<string, { stamp: string; found: HubCollisions }>()

export const mcpConfigAgent = (agent: string): McpConfigAgent | null =>
  MCP_CONFIG_AGENTS.find((known) => known === agent) ?? null

async function stampOf(path: string): Promise<string> {
  const file = await stat(path).catch(() => null)
  return `${path}\0${file ? `${file.mtimeMs}:${file.size}` : 'absent'}`
}

/** The cloud connectors Claude has ever loaded; its config file is only read. */
export async function claudeCloudConnectors(context: AgentMcpConfigContext): Promise<string[]> {
  const path = await claudeGlobalConfigFile(context, readUserClaudeConfigDir(context.env))
  const text = await readAgentConfigText(path, { recoverHeld: false }).catch(() => null)
  const connected = text === null ? null : parseAgentMcpConfigText(text, 'json')
  const names = connected?.claudeAiMcpEverConnected
  return Array.isArray(names) ? names.filter((name) => typeof name === 'string') : []
}

/** What `agent` already reaches from its user files and, with `cwd`, that folder's. */
export async function scanHubCollisions(
  agent: McpConfigAgent,
  context: AgentMcpConfigContext,
  cwd: string | null
): Promise<HubCollisions> {
  const locations = await agentMcpConfigLocations(agent, context, cwd ?? undefined)
  const stamp = (await Promise.all(locations.map(({ path }) => stampOf(path)))).join('\n')
  const key = `${agent}\0${cwd ?? ''}`
  const known = scans.get(key)
  if (known?.stamp === stamp) {
    return known.found
  }
  const [own, cloud] = await Promise.all([
    agentOwnMcpConfig(agent, context.env, cwd),
    agent === 'claude' ? claudeCloudConnectors(context) : []
  ])
  const servers = own.entries.filter(
    (entry) =>
      !own.knotportOwned.has(entry.name) && !entry.disabled && !own.folderDisabled.has(entry.name)
  )
  const found = hubCollisions(servers, cloud)
  if (scans.size >= MAX_SCANS) {
    scans.clear()
  }
  scans.set(key, { stamp, found })
  return found
}

/** The collisions as a client's yields: the owner's choice to serve a group anyway is kept. */
export function yieldsFrom(found: HubCollisions, chosen: HubYields): HubYields {
  return Object.fromEntries(
    HUB_TOOL_GROUPS.flatMap((group) => {
      const to = found[group]
      return to && hubGroupHasTools(group)
        ? [[group, { to, managed: chosen[group]?.managed ?? false }]]
        : []
    })
  )
}

export async function liveHubYields(
  client: ExternalClient,
  context: AgentMcpConfigContext,
  cwd: string | null
): Promise<HubYields> {
  const agent = mcpConfigAgent(client.agent)
  return agent
    ? yieldsFrom(await scanHubCollisions(agent, context, cwd), client.yields)
    : client.yields
}
