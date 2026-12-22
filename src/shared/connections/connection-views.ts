// What Settings › Connections is told: who uses each account, which identities belong to one bot, and
// which MCP servers the agents on this computer already have. No shape here has a place for a secret.
import type { BotConnectorPermissionMode, ConnectorPrincipalType } from '../context-adapters/types'

export const GOOGLE_CONNECTORS = ['gmail', 'google_calendar', 'google_drive'] as const

/** One Google sign-in serves Mail, Calendar and Drive, each with an access of its own; the account
 *  lists itself as `gmail`. */
export const connectorsOfAccount = (connectorId: string): readonly string[] =>
  connectorId === 'gmail' ? GOOGLE_CONNECTORS : [connectorId]

export type ConnectionPrincipal = {
  /** The bot's id, or the attached agent's client id. */
  id: string
  type: ConnectorPrincipalType
  label: string
  /** An attached agent's kind, for its icon. */
  agent?: string
  mode: BotConnectorPermissionMode
  /** Nobody chose the mode: it is what a bot or agent starts with. */
  isDefault: boolean
  allowedRepos?: readonly string[]
  /** A bot from before repository lists, which still writes anywhere the account can. */
  allRepos?: true
  /** The accounts it is limited to; absent for every account. */
  accounts?: readonly string[]
  /** The agent's own server for this service, which it uses instead of Knotport's. */
  yieldedTo?: string
}

/** Stands in for the account of a service nobody is signed in to here. */
export const SIGNED_OUT_ACCOUNT = ''

export type AccountUsage = {
  connectorId: string
  /** `SIGNED_OUT_ACCOUNT` for a service without one. */
  accountId: string
  principals: ConnectionPrincipal[]
}

export type AccountUsageAnswer = { accounts: AccountUsage[] }

export const BOT_IDENTITY_KINDS = ['slack', 'linear', 'github', 'composio', 'app'] as const

export type BotIdentity = {
  /** The bot's connector row it is managed on. */
  key: string
  kind: (typeof BOT_IDENTITY_KINDS)[number]
  app: string
  /** The workspace or account it is; absent when the host doesn't know it yet. */
  label?: string
  status: 'connected' | 'needs_sign_in'
}

export type BotIdentities = { botId: string; name: string; identities: BotIdentity[] }

export type BotIdentitiesAnswer = { bots: BotIdentities[] }

export const MCP_SHARE_TARGET_KINDS = ['client', 'bot'] as const

export type McpShareTarget = {
  kind: (typeof MCP_SHARE_TARGET_KINDS)[number]
  id: string
  label: string
  agent?: string
  shared: boolean
  /** Why it can't be shared with this one: it has a server of that name, or the server is one folder's. */
  blocked?: 'own' | 'folder'
}

export type DiscoveredLocalMcp = {
  /** Opaque; names the row to `mcpHub.discovered.share`. */
  key: string
  name: string
  /** The program or the address, without its arguments' values, headers or query. */
  detail: string
  transport: 'http' | 'command'
  agents: string[]
  projectNames: string[]
  /** False for a server of a folder Knotport doesn't know. */
  shareable: boolean
  targets: McpShareTarget[]
}

export type DiscoveredMcpAnswer = {
  servers: DiscoveredLocalMcp[]
  /** Connectors of the owner's Claude account, which only Claude can use. */
  claudeCloud: string[]
  /** Agents whose MCP file couldn't be read. */
  unreadable: string[]
}
