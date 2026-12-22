import type {
  ContextConnectionSummary,
  ContextConnectorId,
  ContextDisconnectScope
} from '../../shared/context-adapters/types'
import { ConnectorCredentials } from './connector-credentials'
import type { ContextAdapter } from './context-adapter'
import type { ContextIndexDb } from './context-index-db'
import type { ContextVault } from './context-vault'
import {
  findHostAccount,
  NO_HOST_CREDENTIALS,
  type HostCredentials
} from './host-credential-resolver'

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
    private readonly vault: ContextVault,
    private readonly host: HostCredentials = NO_HOST_CREDENTIALS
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

  /** Whether this computer can act as the account right now. */
  async isAccountConnected(connectorId: ContextConnectorId, accountId: string): Promise<boolean> {
    const accounts = await new ConnectorCredentials(
      connectorId,
      this.adapters.get(connectorId)?.displayName ?? String(connectorId),
      this.vault,
      this.host
    ).accounts(accountId)
    return accounts.some((account) => account.status === 'connected')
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
          ...(entry.hostSignIn ? { hostSignIn: true as const } : {}),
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

  /**
   * Ends one account. The computer's own sign-in serves every bot, terminal and client, so ending it
   * needs `scope` to say so: a caller that only knows "disconnect this connector" is refused.
   */
  async disconnectAccount(
    connectorId: ContextConnectorId,
    accountId: string,
    scope?: ContextDisconnectScope
  ): Promise<void> {
    const own = await findHostAccount(this.host, connectorId, accountId)
    if (own) {
      if (!scope) {
        throw new Error(
          'This account is shared by every bot and terminal on this computer. Update Knotport to disconnect it, or turn it off for one bot.'
        )
      }
      await own.resolver.disconnect(own.account.accountId, { revoke: scope === 'provider' })
    }
    const adapter = this.adapters.get(connectorId)
    if (adapter) {
      await adapter.disconnect(accountId)
    }
    await this.vault.removeCredential(connectorId, accountId)
    this.indexDb.deleteByAccount(connectorId, accountId)
  }
}
