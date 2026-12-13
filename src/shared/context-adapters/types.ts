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

export type WriteApprovalRequest = {
  id: string
  botId: string
  connectorId: ContextConnectorId
  accountId?: string
  action: string
  payload: Record<string, unknown>
  summary: string
  idempotencyKey?: string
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

export type BotConnectorPermissionRecord = {
  botId: string
  connectorId: ContextConnectorId
  mode: BotConnectorPermissionMode
  /** Normalized `owner/repo` lowercase allowlist for GitHub write actions. */
  allowedRepos?: readonly string[]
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
      reason: 'connector_off' | 'write_forbidden' | 'non_owner_denied' | 'repo_not_allowed'
      mode: BotConnectorPermissionMode
    }

export type ContextAuditRecord = {
  id: string
  timestamp: number
  botId: string
  connectorId: ContextConnectorId
  operation: ContextOperation
  decision: 'allow' | 'deny' | 'requires_approval'
  reason: ContextAccessReason
  callerIsOwner: boolean
  purpose?: string
}
