// How an agent's own MCP servers and cloud connectors are recognised as serving what a hub group
// serves. A model shown two near-identical tool sets picks between them unpredictably, so the hub
// leaves such a group to the agent.
import { MCP_SERVER_CATALOG } from '../mcp-servers/mcp-server-catalog'
import type { HubYield } from './hub-clients'
import type { HubToolGroup } from './hub-tool-groups'

export type HubCollisionRule = {
  group: HubToolGroup
  /** Lowercased server or connector names that serve the same service. */
  names: readonly string[]
  /** Hosts of HTTP servers that serve it. */
  urlHosts: readonly string[]
  /** Parts of a command server's package or program. */
  commandHints: readonly string[]
}

const GOOGLE_WORKSPACE = ['google-workspace', 'google_workspace', 'workspace-mcp']
const APPLE = ['apple-mcp']

/** What the server catalog already knows of the service. */
function catalogued(id: string): Pick<HubCollisionRule, 'names' | 'urlHosts'> {
  const entry = MCP_SERVER_CATALOG.find((known) => known.id === id)
  return entry
    ? {
        names: [entry.id, entry.name.toLowerCase(), `claude.ai ${entry.name.toLowerCase()}`],
        urlHosts: [new URL(entry.url).host]
      }
    : { names: [], urlHosts: [] }
}

export const HUB_COLLISION_RULES: readonly HubCollisionRule[] = [
  {
    group: 'gmail',
    names: ['gmail', 'google-mail', 'claude.ai gmail', ...GOOGLE_WORKSPACE],
    urlHosts: [],
    commandHints: ['gmail', ...GOOGLE_WORKSPACE]
  },
  {
    group: 'google_calendar',
    names: [
      'google-calendar',
      'google_calendar',
      'google calendar',
      'gcal',
      'claude.ai google calendar',
      ...GOOGLE_WORKSPACE
    ],
    urlHosts: [],
    commandHints: ['google-calendar', 'gcal', ...GOOGLE_WORKSPACE]
  },
  {
    group: 'google_drive',
    names: [
      'google-drive',
      'google_drive',
      'google drive',
      'gdrive',
      'claude.ai google drive',
      ...GOOGLE_WORKSPACE
    ],
    urlHosts: [],
    commandHints: ['google-drive', 'gdrive', ...GOOGLE_WORKSPACE]
  },
  {
    group: 'github',
    ...catalogued('github'),
    commandHints: ['server-github', 'github-mcp-server']
  },
  { group: 'linear', ...catalogued('linear'), commandHints: ['linear-mcp', 'mcp.linear.app'] },
  {
    group: 'apple-calendar',
    names: ['apple-calendar', ...APPLE],
    urlHosts: [],
    commandHints: ['apple-calendar', ...APPLE]
  },
  {
    group: 'apple-reminders',
    names: ['apple-reminders', ...APPLE],
    urlHosts: [],
    commandHints: ['apple-reminders', ...APPLE]
  },
  {
    group: 'apple-contacts',
    names: ['apple-contacts', ...APPLE],
    urlHosts: [],
    commandHints: ['apple-contacts', ...APPLE]
  }
]

/** A server the agent loads by itself: its name, and the URL or command line behind it. */
export type AgentOwnServer = { name: string; detail?: string }

const hostOf = (detail: string): string | null =>
  URL.canParse(detail) ? new URL(detail).host.toLowerCase() : null

function serves(rule: HubCollisionRule, server: AgentOwnServer): boolean {
  if (rule.names.includes(server.name.toLowerCase())) {
    return true
  }
  const detail = server.detail?.toLowerCase()
  if (!detail) {
    return false
  }
  const host = hostOf(detail)
  return host === null
    ? rule.commandHints.some((hint) => detail.includes(hint))
    : rule.urlHosts.includes(host)
}

/** The agent's own way to each group it already reaches; a local server before a cloud connector. */
export function hubCollisions(
  servers: readonly AgentOwnServer[],
  cloudConnectors: readonly string[]
): Partial<Record<HubToolGroup, HubYield['to']>> {
  const found: Partial<Record<HubToolGroup, HubYield['to']>> = {}
  for (const rule of HUB_COLLISION_RULES) {
    const local = servers.find((server) => serves(rule, server))
    const cloud = cloudConnectors.find((name) => rule.names.includes(name.toLowerCase()))
    if (local) {
      found[rule.group] = { kind: 'local-mcp', name: local.name }
    } else if (cloud) {
      found[rule.group] = { kind: 'claude-cloud', name: cloud }
    }
  }
  return found
}
