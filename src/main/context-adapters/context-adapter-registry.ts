import type {
  ContextConnectionSummary,
  ContextConnectorId
} from '../../shared/context-adapters/types'
import type { ContextAdapter } from './context-adapter'
import type { ContextIndexDb } from './context-index-db'
import type { ContextVault } from './context-vault'

export type SyncAccountResult = {
  connectorId: ContextConnectorId
  accountId: string
  indexedCount: number
  nextCursor: string | null
  syncedAt: number
}

export class ContextAdapterRegistry {
  private readonly adapters = new Map<ContextConnectorId, ContextAdapter>()

  constructor(
    private readonly indexDb: ContextIndexDb,
    private readonly vault: ContextVault
  ) {}

  register(adapter: ContextAdapter): void {
    this.adapters.set(adapter.id, adapter)
  }

  get(connectorId: ContextConnectorId): ContextAdapter | undefined {
    return this.adapters.get(connectorId)
  }

  list(): readonly ContextAdapter[] {
    return [...this.adapters.values()]
  }

  async listConnections(): Promise<ContextConnectionSummary[]> {
    const summaries: ContextConnectionSummary[] = []
    for (const adapter of this.adapters.values()) {
      const statuses = await adapter.status()
      for (const entry of statuses) {
        const cursor = this.indexDb.getCursor(adapter.id, entry.accountId)
        summaries.push({
          connectorId: adapter.id,
          displayName: adapter.displayName,
          accountId: entry.accountId,
          accountLabel: entry.accountLabel,
          status: entry.status,
          capabilities: adapter.capabilities,
          indexedItemCount: this.indexDb.countItems(adapter.id, entry.accountId),
          lastSyncedAt: cursor?.lastSyncedAt ?? undefined,
          lastError: entry.lastError ?? cursor?.lastError ?? undefined
        })
      }
    }
    return summaries
  }

  async syncAccount(
    connectorId: ContextConnectorId,
    accountId: string
  ): Promise<SyncAccountResult> {
    const adapter = this.adapters.get(connectorId)
    if (!adapter) {
      throw new Error(`Context adapter not registered: ${String(connectorId)}`)
    }
    const existingCursor = this.indexDb.getCursor(connectorId, accountId)
    const syncedAt = Date.now()
    try {
      const result = await adapter.syncIncremental(accountId, existingCursor?.cursor ?? null)
      const indexedCount = this.indexDb.upsertItems(result.items)
      this.indexDb.setCursor({
        connectorId,
        accountId,
        cursor: result.nextCursor,
        lastSyncedAt: syncedAt,
        lastError: null
      })
      return {
        connectorId,
        accountId,
        indexedCount,
        nextCursor: result.nextCursor,
        syncedAt
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.indexDb.setCursor({
        connectorId,
        accountId,
        cursor: existingCursor?.cursor ?? null,
        lastSyncedAt: existingCursor?.lastSyncedAt ?? null,
        lastError: message
      })
      throw error
    }
  }

  async disconnectAccount(connectorId: ContextConnectorId, accountId: string): Promise<void> {
    const adapter = this.adapters.get(connectorId)
    if (adapter) {
      await adapter.disconnect(accountId)
    }
    await this.vault.removeCredential(connectorId, accountId)
    this.indexDb.deleteByAccount(connectorId, accountId)
  }
}
