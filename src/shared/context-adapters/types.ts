export const CONTEXT_CONNECTOR_IDS = [
  'gmail',
  'google_calendar',
  'google_drive',
  'github',
  'linear',
  'slack',
  'timneh'
] as const

export type KnownContextConnectorId = (typeof CONTEXT_CONNECTOR_IDS)[number]

export type ContextConnectorId = KnownContextConnectorId | (string & {})

export const BOT_CONNECTOR_PERMISSION_MODES = ['off', 'read', 'ask_on_write', 'auto_write'] as const

export type BotConnectorPermissionMode = (typeof BOT_CONNECTOR_PERMISSION_MODES)[number]

export type ContextItemKind =
  | 'email'
  | 'calendar_event'
  | 'document'
  | 'issue'
  | 'pull_request'
  | 'comment'
  | 'message'
  | 'chat_message'
  | 'memory_entry'
  | 'file'

export type ContextItem = {
  id: string
  connectorId: ContextConnectorId
  accountId: string
  kind: ContextItemKind
  title: string
  snippet: string
  body: string
  authors: readonly string[]
  participants: readonly string[]
  timestamp: number
  sourceUrl?: string
  threadId?: string
  metadata: Record<string, unknown>
  updatedAt: number
}

export type ContextQuery = {
  query: string
  connectorIds?: readonly ContextConnectorId[]
  accountId?: string
  kind?: ContextItemKind
  after?: number
  before?: number
  limit?: number
  purpose?: string
}

export type ContextWriteAction = {
  connectorId: ContextConnectorId
  accountId?: string
  action: string
  payload: Record<string, unknown>
  summary?: string
  idempotencyKey?: string
}

export type WriteApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'executed'
  | 'failed'
  | 'expired'

/** The host method an approved request runs, with the exact arguments the owner approved. */
export type WriteApprovalReplay = {
  method: string
  params: Record<string, unknown>
}

export type WriteApprovalRequest = {
  id: string
  /** The asking principal's key: a bot's id, or `external_client:<id>`. */
  botId: string
  /** Absent from hosts that predate external clients: a bot. */
  principalType?: ConnectorPrincipalType
  /** The asker's display name when it asked, never an id. */
  requesterLabel?: string
  connectorId: ContextConnectorId
  accountId?: string
  action: string
  payload: Record<string, unknown>
  summary: string
  idempotencyKey?: string
  replay?: WriteApprovalReplay
  /** Binds the approval to who asked, where it acts and what it runs. */
  digest?: string
  /** The chat that asked, told how it ended. */
  originSessionId?: string
  /** On a request a client reads: the bot whose Needs you lists it on a phone. Never stored. */
  needsYouBotId?: string
  status: WriteApprovalStatus
  createdAt: number
  expiresAt?: number
  resolvedAt?: number
  rejectionReason?: string
  executionResult?: Record<string, unknown>
  executionError?: string
}

export type ContextConnectionStatus =
  | 'connected'
  | 'disconnected'
  | 'needs_reauth'
  | 'syncing'
  | 'error'

export type ContextConnectorCapabilities = {
  canRead: boolean
  canWrite: boolean
  supportsIncrementalSync: boolean
}

export type ContextConnectionSummary = {
  connectorId: ContextConnectorId
  displayName: string
  accountId: string
  accountLabel: string
  status: ContextConnectionStatus
  capabilities: ContextConnectorCapabilities
  /** The computer's own sign-in, which every bot and terminal here uses. Disconnecting it needs a
   *  `scope`; absent for one only the connector vault holds, and from an older host. */
  hostSignIn?: true
  indexedItemCount?: number
  lastSyncedAt?: number
  lastError?: string
}

export const CONTEXT_CONNECT_MODES = ['auto', 'token', 'oauth'] as const

export type ContextConnectMode = (typeof CONTEXT_CONNECT_MODES)[number]

export type ContextConnectConnectorResult =
  | {
      status: 'connected'
      connection: ContextConnectionSummary
      indexedCount?: number
      syncWarning?: string
    }
  | {
      status: 'needs_credentials'
      connectorId: ContextConnectorId
      oauthAvailable: boolean
      reason: string
    }
  | {
      status: 'oauth_started'
      connectorId: ContextConnectorId
      flowId: string
      authorizeUrl?: string
      reason: string
    }

/** How far a disconnect reaches. Turning a connector off for one bot is its own permission row. */
export const CONTEXT_DISCONNECT_SCOPES = ['this_computer', 'provider'] as const

export type ContextDisconnectScope = (typeof CONTEXT_DISCONNECT_SCOPES)[number]

/** Who a connector grant belongs to. External MCP clients share the bots' table and policy. */
export const CONNECTOR_PRINCIPAL_TYPES = ['bot', 'external_client'] as const

export type ConnectorPrincipalType = (typeof CONNECTOR_PRINCIPAL_TYPES)[number]

/**
 * How a grant row came to be. `explicit`: the owner set it. `preset`: written with a built-in bot
 * (the Superagent's read access) before the owner connected anything. `baseline`: the standing
 * default of a bot nobody configured, which covers its live tools but never the context index or a
 * brokered raw credential.
 */
export const CONNECTOR_GRANT_ORIGINS = ['explicit', 'preset', 'baseline'] as const

export type ConnectorGrantOrigin = (typeof CONNECTOR_GRANT_ORIGINS)[number]

/** What a grant is narrowed to; an absent field is no narrowing, an empty list is nothing. */
export type ConnectorGrantScope = {
  accounts?: readonly string[]
  mcpServers?: readonly string[]
  /** The host's servers a bot that takes all of them doesn't: its owner turned these off. */
  mcpServersOff?: readonly string[]
  /** GitHub writes reach every repository; only a baseline or migrated row carries it. */
  allRepos?: true
  /** The agent's own server for the same service, which an external client uses instead. */
  yieldedTo?: string
}

export type BotConnectorPermissionRecord = {
  botId: string
  connectorId: ContextConnectorId
  mode: BotConnectorPermissionMode
  /** Normalized `owner/repo` lowercase allowlist for GitHub write actions. */
  allowedRepos?: readonly string[]
  /** Absent from hosts that predate the single grant table. */
  scope?: ConnectorGrantScope
  origin?: ConnectorGrantOrigin
  updatedAt: number
}

export type ContextOperation = 'read' | 'write'

export type ContextCallerContext = {
  isOwner: boolean
  isGroup?: boolean
  isExternalSandbox?: boolean
  /** Connectors explicitly scoped for a non-owner caller; absent means deny all private connectors. */
  explicitlyScopedConnectorIds?: readonly ContextConnectorId[]
  requesterId?: string
  purpose?: string
}

export type ContextAccessReason =
  | 'allowed'
  | 'requires_write_approval'
  | 'connector_off'
  | 'write_forbidden'
  | 'non_owner_denied'
  | 'repo_not_allowed'
  | 'account_not_allowed'
  /** What would run isn't what the owner approved. */
  | 'approval_mismatch'
  /** The external client that asked was removed. */
  | 'client_revoked'

export type ContextAccessDecision =
  | {
      allowed: true
      decision: 'allow'
      reason: 'allowed'
      mode: BotConnectorPermissionMode
    }
  | {
      allowed: false
      decision: 'requires_approval'
      reason: 'requires_write_approval'
      mode: 'ask_on_write'
      approvalRequest: Omit<WriteApprovalRequest, 'id' | 'status' | 'createdAt'>
    }
  | {
      allowed: false
      decision: 'deny'
      reason:
        | 'connector_off'
        | 'write_forbidden'
        | 'non_owner_denied'
        | 'repo_not_allowed'
        | 'account_not_allowed'
        | 'approval_mismatch'
        | 'client_revoked'
      mode: BotConnectorPermissionMode
    }

export type ContextAuditRecord = {
  id: string
  timestamp: number
  botId: string
  /** Absent from rows written before external clients: a bot. */
  principalType?: ConnectorPrincipalType
  connectorId: ContextConnectorId
  operation: ContextOperation
  decision: 'allow' | 'deny' | 'requires_approval'
  reason: ContextAccessReason
  callerIsOwner: boolean
  purpose?: string
}
