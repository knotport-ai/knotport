import { GRANT_DEFAULTS_EPOCH } from '../../shared/mcp-hub/hub-defaults'
import type { ConnectorGrantStore } from './connector-grant-store'
import {
  grantDefaultsMigrated,
  GRANT_DEFAULTS_EPOCH_KEY,
  seedBotGrants,
  type GrantBot
} from './connector-grants'

/**
 * Gives every bot that exists now the rows it would have had, once, before the defaults change:
 * seeding is lazy, so without this an old bot not yet read would be taken for a new one.
 */
export function migrateGrantDefaults(store: ConnectorGrantStore, bots: readonly GrantBot[]): void {
  if (grantDefaultsMigrated(store)) {
    return
  }
  store.transact(() => {
    if (grantDefaultsMigrated(store)) {
      return
    }
    for (const bot of bots) {
      seedBotGrants(store, bot)
    }
    store.setMeta(GRANT_DEFAULTS_EPOCH_KEY, GRANT_DEFAULTS_EPOCH)
    store.setMeta('defaults_migrated_at', new Date().toISOString())
  })
}
