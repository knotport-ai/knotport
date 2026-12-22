// What the single grant table means for a bot: the rows a bot starts with, what the owner's Google and
// MCP switches write, and the read-only fields older clients still find on the bot's record.
import type { Bot } from '../../shared/bot-types'
import { isChiefOfStaffBot } from '../../shared/bots/chief-of-staff-policy'
import type {
  BotConnectorPermissionMode,
  ContextConnectorId
} from '../../shared/context-adapters/types'
import type { HubYields } from '../../shared/mcp-hub/hub-clients'
import {
  BOT_DEFAULT_MODES,
  EXTERNAL_CLIENT_DEFAULT_MODES,
  GRANT_DEFAULTS_EPOCH
} from '../../shared/mcp-hub/hub-defaults'
import type { HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import { externalClientPrincipalKey } from './connector-grant-store'
import { googleEmailKey, type BotGoogleAccess } from '../../shared/google/google-bot-accounts'
import type {
  ConnectorGrant,
  ConnectorGrantStore,
  ConnectorGrantWrite
} from './connector-grant-store'

export const GOOGLE_GRANT_CONNECTORS = ['gmail', 'google_calendar', 'google_drive'] as const
export const HOST_MCP_CONNECTOR = 'host_mcp'
export const NETWORK_CONNECTOR = 'network'

export const GRANT_DEFAULTS_EPOCH_KEY = 'defaults_epoch'

/** True once every bot from before the asking defaults has its rows, so an unseeded one is new. */
export function grantDefaultsMigrated(store: ConnectorGrantStore): boolean {
  return store.meta(GRANT_DEFAULTS_EPOCH_KEY) === GRANT_DEFAULTS_EPOCH
}

/** What a connector is granted when nothing says otherwise: asking before each write, since
 *  `migrateGrantDefaults` gave every earlier bot what it had. A Superagent only reads. */
function defaultMode(
  store: ConnectorGrantStore,
  bot: GrantBot,
  connector: keyof typeof BOT_DEFAULT_MODES
): BotConnectorPermissionMode {
  return grantDefaultsMigrated(store)
    ? isChiefOfStaffBot(bot)
      ? 'read'
      : BOT_DEFAULT_MODES[connector]
    : 'auto_write'
}

/** The live tools every bot has had from the start: its owner's gh and Linear, posting where it was
 *  woken, and publishing pages. They are rows like any other, so the owner can turn each one off. */
const BASELINE_CONNECTORS = ['github', 'linear', 'slack', NETWORK_CONNECTOR] as const

export type BotGrantFields = Pick<
  Bot,
  'google' | 'googleAccounts' | 'hostMcpServers' | 'allowedMcpServers'
>
export type GrantBot = BotGrantFields &
  Pick<Bot, 'id'> &
  Partial<Pick<Bot, 'chiefOfStaff' | 'name'>>

const BOT_GRANT_FIELDS = [
  'google',
  'googleAccounts',
  'hostMcpServers',
  'allowedMcpServers'
] as const satisfies readonly (keyof BotGrantFields)[]

export function editsBotGrants(updates: Partial<BotGrantFields>): boolean {
  return BOT_GRANT_FIELDS.some((field) => field in updates)
}

function googleRows(store: ConnectorGrantStore, botId: string): ConnectorGrant[] {
  return GOOGLE_GRANT_CONNECTORS.flatMap((connector) => store.find(botId, connector) ?? [])
}

/** Google reads as on once the owner allowed any of it; a preset waits for the owner. */
function googleAllowed(rows: readonly ConnectorGrant[]): boolean {
  return rows.some((row) => row.mode !== 'off' && row.origin !== 'preset')
}

function rewrite(row: ConnectorGrant, change: Partial<ConnectorGrantWrite>): ConnectorGrantWrite {
  return {
    mode: row.mode,
    ...(row.allowedRepos !== undefined ? { allowedRepos: row.allowedRepos } : {}),
    scope: row.scope,
    origin: row.origin,
    principalType: row.principalType,
    ...change
  }
}

function accountScope(bot: BotGrantFields): { accounts?: readonly string[] } {
  return bot.googleAccounts === undefined ? {} : { accounts: bot.googleAccounts }
}

function turnGoogleOn(store: ConnectorGrantStore, bot: GrantBot): void {
  const rows = googleRows(store, bot.id)
  const wasOn = googleAllowed(rows)
  const accounts = accountScope(bot)
  const nothingKept = rows.every((row) => row.mode === 'off' && row.scope.resumeMode === undefined)
  for (const connector of GOOGLE_GRANT_CONNECTORS) {
    const fresh = isChiefOfStaffBot(bot) ? 'read' : defaultMode(store, bot, connector)
    const row = rows.find((entry) => entry.connectorId === connector)
    if (!row) {
      if (!wasOn && !store.has(bot.id, connector)) {
        store.put(bot.id, connector, { mode: fresh, scope: accounts, origin: 'explicit' })
      }
      continue
    }
    const { resumeMode, accounts: _accounts, ...scope } = row.scope
    const mode =
      row.mode !== 'off' || wasOn ? row.mode : (resumeMode ?? (nothingKept ? fresh : 'off'))
    store.put(
      bot.id,
      connector,
      rewrite(row, { mode, scope: { ...scope, ...accounts }, origin: 'explicit' })
    )
  }
}

function turnGoogleOff(store: ConnectorGrantStore, botId: string): void {
  for (const row of googleRows(store, botId)) {
    const { accounts: _accounts, ...scope } = row.scope
    store.put(
      botId,
      row.connectorId,
      rewrite(row, {
        mode: 'off',
        scope: { ...scope, ...(row.mode !== 'off' ? { resumeMode: row.mode } : {}) },
        origin: 'explicit'
      })
    )
  }
}

function hostMcpGrant(bot: BotGrantFields): ConnectorGrantWrite | null {
  if (bot.allowedMcpServers) {
    const mcpServers = bot.allowedMcpServers
    return { mode: mcpServers.length > 0 ? 'auto_write' : 'off', scope: { mcpServers } }
  }
  return bot.hostMcpServers === true ? { mode: 'auto_write' } : null
}

/** Moves a bot saved with Google switches of its own onto the table, changing nothing it can do. */
function adoptGoogleFields(store: ConnectorGrantStore, bot: GrantBot): void {
  const rows = googleRows(store, bot.id)
  if (bot.google === true) {
    for (const connector of GOOGLE_GRANT_CONNECTORS) {
      if (!store.has(bot.id, connector)) {
        store.put(bot.id, connector, {
          mode: defaultMode(store, bot, connector),
          scope: accountScope(bot),
          origin: 'baseline'
        })
      }
    }
    for (const row of rows) {
      const scope = { ...row.scope, ...accountScope(bot) }
      store.put(bot.id, row.connectorId, rewrite(row, { scope, origin: 'explicit' }))
    }
  } else if (bot.google === false) {
    // The owner turned Google off on one of the two switches: off wins.
    turnGoogleOff(store, bot.id)
  } else if (isChiefOfStaffBot(bot)) {
    for (const row of rows) {
      if (row.mode === 'read') {
        store.put(bot.id, row.connectorId, rewrite(row, { origin: 'preset' }))
      }
    }
  }
}

/**
 * Gives a bot its explicit rows, once: a bot from before the single table gets what it could already
 * do, and a new one the same standing defaults. A row already there is the owner's and stays.
 * Returns whether it wrote anything, so the caller can refresh the bot's record.
 */
export function seedBotGrants(store: ConnectorGrantStore, bot: GrantBot): boolean {
  if (store.isSeeded(bot.id)) {
    return false
  }
  return store.transact(() => {
    if (store.isSeeded(bot.id)) {
      return false
    }
    for (const connector of BASELINE_CONNECTORS) {
      if (!store.has(bot.id, connector)) {
        store.put(bot.id, connector, {
          mode: defaultMode(store, bot, connector),
          origin: 'baseline',
          ...(connector === 'github' && !grantDefaultsMigrated(store)
            ? { scope: { allRepos: true as const } }
            : {})
        })
      }
    }
    adoptGoogleFields(store, bot)
    const hostMcp = hostMcpGrant(bot)
    if (hostMcp && !store.has(bot.id, HOST_MCP_CONNECTOR)) {
      store.put(bot.id, HOST_MCP_CONNECTOR, hostMcp)
    }
    store.markSeeded(bot.id)
    return true
  })
}

/** Gives a newly attached external agent its rows: asking before each write for what this host has,
 *  and off where the agent already has its own way to the service. */
export function seedExternalClientGrants(
  store: ConnectorGrantStore,
  clientId: string,
  groups: readonly HubToolGroup[],
  yields: HubYields = {}
): void {
  const principalKey = externalClientPrincipalKey(clientId)
  store.transact(() => {
    for (const group of groups) {
      const yielded = yields[group]
      store.put(principalKey, group, {
        mode: yielded && !yielded.managed ? 'off' : EXTERNAL_CLIENT_DEFAULT_MODES[group],
        origin: 'baseline',
        principalType: 'external_client',
        ...(yielded && !yielded.managed ? { scope: { yieldedTo: yielded.to.name } } : {})
      })
    }
    store.markSeeded(principalKey)
  })
}

/**
 * An older Knotport on the same files knows only the bot's record, so an Off it wrote there never
 * reached the table. Off wins; nothing the record allows is ever added.
 */
export function honorRecordedOff(store: ConnectorGrantStore, bot: GrantBot): void {
  store.transact(() => {
    if (bot.google !== true && botGoogleOn(store, bot.id)) {
      turnGoogleOff(store, bot.id)
    }
    const hostMcp = store.find(bot.id, HOST_MCP_CONNECTOR)
    if (hostMcp && hostMcp.mode !== 'off' && hostMcpGrant(bot) === null) {
      store.put(bot.id, HOST_MCP_CONNECTOR, { mode: 'off' })
    }
  })
}

/** Writes the owner's Google or MCP switch to the table. `before` is the bot as saved. */
export function recordBotGrantEdit(
  store: ConnectorGrantStore,
  before: GrantBot,
  after: GrantBot
): void {
  store.transact(() => {
    seedBotGrants(store, before)
    if (before.google !== after.google || before.googleAccounts !== after.googleAccounts) {
      if (after.google === true) {
        turnGoogleOn(store, after)
      } else {
        turnGoogleOff(store, after.id)
      }
    }
    if (
      before.hostMcpServers !== after.hostMcpServers ||
      before.allowedMcpServers !== after.allowedMcpServers
    ) {
      store.put(after.id, HOST_MCP_CONNECTOR, hostMcpGrant(after) ?? { mode: 'off' })
    }
  })
}

/** Gives a built-in bot its read access before anything is connected. */
export function presetReadGrants(
  store: ConnectorGrantStore,
  botId: string,
  connectorIds: readonly ContextConnectorId[]
): void {
  store.transact(() => {
    for (const connectorId of connectorIds) {
      store.put(botId, connectorId, { mode: 'read', origin: 'preset' })
    }
  })
}

export function botGoogleOn(store: ConnectorGrantStore, botId: string): boolean {
  return googleAllowed(googleRows(store, botId))
}

/** The Google accounts a bot may act as, for one Google connector or for any of them. */
export function botGoogleGrantAccess(
  store: ConnectorGrantStore,
  botId: string,
  connector?: ContextConnectorId
): BotGoogleAccess {
  const rows = googleRows(store, botId).filter(
    (row) => row.mode !== 'off' && (connector === undefined || row.connectorId === connector)
  )
  if (rows.length === 0) {
    return { kind: 'off' }
  }
  const accounts = rows.find((row) => row.scope.accounts !== undefined)?.scope.accounts
  return accounts === undefined
    ? { kind: 'all' }
    : { kind: 'some', accounts: accounts.map(googleEmailKey) }
}

export type HostMcpAccess =
  | { kind: 'off' }
  | { kind: 'all' }
  | { kind: 'some'; servers: readonly string[] }

export function botHostMcpGrantAccess(store: ConnectorGrantStore, botId: string): HostMcpAccess {
  const row = store.find(botId, HOST_MCP_CONNECTOR)
  if (!row || row.mode === 'off') {
    return { kind: 'off' }
  }
  const servers = row.scope.mcpServers
  return servers === undefined ? { kind: 'all' } : { kind: 'some', servers }
}

/** The bot's record with the table's answer in the fields older clients read; the same object when
 *  nothing differs. */
export function withGrantFields<T extends GrantBot>(store: ConnectorGrantStore, bot: T): T {
  const rows = googleRows(store, bot.id)
  const on = googleAllowed(rows)
  const accounts = on
    ? rows.find((row) => row.mode !== 'off' && row.scope.accounts !== undefined)?.scope.accounts
    : undefined
  const hostMcp = store.find(bot.id, HOST_MCP_CONNECTOR)
  const servers = hostMcp?.scope.mcpServers
  const next: BotGrantFields = {
    google: on ? true : bot.google === undefined ? undefined : false,
    googleAccounts: accounts ? [...accounts] : undefined,
    allowedMcpServers: servers ? [...servers] : undefined,
    // A server list replaces the host-wide switch, which then says nothing.
    hostMcpServers: servers
      ? bot.hostMcpServers
      : hostMcp && hostMcp.mode !== 'off'
        ? true
        : bot.hostMcpServers === true
          ? undefined
          : bot.hostMcpServers
  }
  const changed = BOT_GRANT_FIELDS.filter(
    (field) => JSON.stringify(next[field]) !== JSON.stringify(bot[field])
  )
  return changed.length === 0
    ? bot
    : { ...bot, ...Object.fromEntries(changed.map((field) => [field, next[field]])) }
}
