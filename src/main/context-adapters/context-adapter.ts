import type {
  ContextConnectionStatus,
  ContextConnectorCapabilities,
  ContextConnectorId,
  ContextItem,
  ContextQuery,
  ContextWriteAction
} from '../../shared/context-adapters/types'

export type ContextSyncResult = {
  items: readonly ContextItem[]
  deletedIds: readonly string[]
  nextCursor: string | null
  hasMore: boolean
}

export type ContextWriteResult = {
  ok: boolean
  itemId?: string
  sourceUrl?: string
  data: Record<string, unknown>
}

export type ContextAdapterStatus = {
  connectorId: ContextConnectorId
  accountId: string
  accountLabel: string
  status: ContextConnectionStatus
  hostSignIn?: true
  lastError?: string
}

export type ContextWriteExecutionOptions = {
  /** Explicit per-bot repository allowlist (`owner/repo`, lowercase) enforced by GitHub writes. */
  allowedRepos?: readonly string[]
  /** When true (e.g. `auto_write`), require a non-empty `allowedRepos` allowlist. */
  requireRepoAllowlist?: boolean
}

export type ContextAdapter = {
  readonly id: ContextConnectorId
  readonly displayName: string
  readonly capabilities: ContextConnectorCapabilities

  connect(params: Record<string, unknown>): Promise<ContextAdapterStatus>
  disconnect(accountId: string): Promise<void>
  status(accountId?: string): Promise<readonly ContextAdapterStatus[]>

  syncIncremental(accountId: string, cursor: string | null): Promise<ContextSyncResult>
  search?(accountId: string, query: ContextQuery): Promise<readonly ContextItem[]>
  getItem?(accountId: string, itemId: string): Promise<ContextItem | null>
  executeWrite(
    accountId: string,
    action: ContextWriteAction,
    options?: ContextWriteExecutionOptions
  ): Promise<ContextWriteResult>
}
