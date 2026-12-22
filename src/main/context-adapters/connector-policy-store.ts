// Where connector policy is read from, and the one door every reader goes through: a bot has its
// explicit rows before anything judges it, so a missing row always means Off.
import { getContextAdapterRuntime, peekContextAdapterRuntime } from './context-adapter-runtime'
import type { ContextAdapterRuntime } from './context-adapter-runtime'
import type { ConnectorGrantStore } from './connector-grant-store'
import { honorRecordedOff, seedBotGrants, withGrantFields, type GrantBot } from './connector-grants'
import { shareAppleSource, shareConnections } from './shared-connections'
import { migrateGrantDefaults } from './grant-defaults-migration'
import { ContextIndexDb } from './context-index-db'

export type ConnectorPolicyStore = Pick<ContextAdapterRuntime, 'indexDb'> &
  Partial<Pick<ContextAdapterRuntime, 'approvalQueue'>>

export type ConnectorGrantBots = {
  find: (botId: string) => GrantBot | undefined
  /** Every bot on this host, as saved. */
  list: () => readonly GrantBot[]
  /** The table changed what the bot's record says: save the record again. */
  refresh: (botId: string) => void
}

let bots: ConnectorGrantBots | null = null
/** The bots each open table was checked for since this process started. */
const checkedBots = new WeakMap<ConnectorGrantStore, Set<string>>()
let testFallbackIndexDb: ContextIndexDb | null = null

/** The host's bots, handed in by the runtime that owns them. */
export function installConnectorGrantBots(source: ConnectorGrantBots): ConnectorGrantBots {
  bots = source
  return source
}

export function resolvePolicyStore(override?: ConnectorPolicyStore): ConnectorPolicyStore {
  if (override) {
    return override
  }
  const active = peekContextAdapterRuntime()
  if (active) {
    return active
  }
  if (process.env.VITEST === 'true') {
    testFallbackIndexDb ??= new ContextIndexDb(':memory:')
    return { indexDb: testFallbackIndexDb }
  }
  return getContextAdapterRuntime()
}

/** The tables this process has checked for the bots that predate the asking defaults. */
const migrated = new WeakSet<ConnectorGrantStore>()

/** Runs before anything reads the table and before a bot is made, so a bot made now is known as new. */
export function ensureGrantDefaults(override?: ConnectorPolicyStore): void {
  const store = resolvePolicyStore(override).indexDb.grants
  if (bots && !migrated.has(store)) {
    migrateGrantDefaults(store, bots.list())
    migrated.add(store)
  }
}

export function _resetLiveConnectorPolicyTestFallbackForTests(): void {
  testFallbackIndexDb?.close()
  testFallbackIndexDb = null
}

/** The grant table with this bot's rows in it. `bot` when the caller holds its record already. */
export function grantsOfBot(
  bot: GrantBot | string,
  override?: ConnectorPolicyStore
): ConnectorGrantStore {
  ensureGrantDefaults(override)
  const store = resolvePolicyStore(override).indexDb.grants
  const botId = typeof bot === 'string' ? bot : bot.id
  const checked = checkedBots.get(store) ?? new Set<string>()
  checkedBots.set(store, checked)
  if (checked.has(botId)) {
    return store
  }
  const record = typeof bot === 'string' ? bots?.find(bot) : bot
  if (record) {
    checked.add(botId)
    if (!seedBotGrants(store, record)) {
      honorRecordedOff(store, record)
    }
    shareConnections(store, record)
    if (withGrantFields(store, record) !== record) {
      bots?.refresh(botId)
    }
  }
  return store
}

/** The bot's name, for the owner to read; undefined for one this host doesn't know. */
export function botName(botId: string): string | undefined {
  return bots?.find(botId)?.name
}

/** A deleted bot's grants go with it. */
export function forgetBotGrants(botId: string): void {
  const store = resolvePolicyStore().indexDb.grants
  store.remove(botId)
  checkedBots.get(store)?.delete(botId)
}

/** The owner connected Mac data for one bot, so every bot of this host may use it. */
export function shareAppleWithEveryBot(source: string): void {
  if (bots) {
    shareAppleSource(resolvePolicyStore().indexDb.grants, source, bots.list())
  }
}

/** After the owner changes a row directly, the bot's record follows it. */
export function refreshBotGrantFields(botId: string): void {
  bots?.refresh(botId)
}
